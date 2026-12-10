import { EngineNotSupportedError } from '../../common/errors/engine-not-supported.error';
import { EngineNotReadyError } from '../../common/errors/engine-not-ready.error';
import { EngineRefusedError } from '../../common/errors/engine-refused.error';
import { EngineStatus } from '../interfaces/whatsapp-engine.interface';
import { ZernioAdapter } from './zernio.adapter';

const CONFIG = { sessionId: 'sess-1', accountId: 'acc-1', apiKey: 'key-1' };

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: 'x',
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

describe('ZernioAdapter', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  async function readyAdapter(): Promise<ZernioAdapter> {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ phone: { display_phone_number: '+5511999999999', verified_name: 'Atendimento' } }),
    );
    const adapter = new ZernioAdapter(CONFIG);
    await adapter.initialize({});
    return adapter;
  }

  describe('initialize', () => {
    it('reaches READY and reports the connected number from GET /v1/whatsapp/number-info', async () => {
      const onReady = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+5511999999999', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onReady });

      expect(adapter.getStatus()).toBe(EngineStatus.READY);
      expect(adapter.getPhoneNumber()).toBe('+5511999999999');
      expect(adapter.getPushName()).toBe('Atendimento');
      expect(onReady).toHaveBeenCalledWith('+5511999999999', 'Atendimento');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/v1/whatsapp/number-info?accountId=acc-1'),
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('never issues a QR code: this engine connects by account id, not by pairing', async () => {
      const adapter = await readyAdapter();
      expect(adapter.getQRCode()).toBeNull();
      await expect(adapter.requestPairingCode()).rejects.toThrow(EngineNotSupportedError);
    });

    it('goes to FAILED and rethrows when Zernio refuses the account', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'not found' }, false, 404));
      const adapter = new ZernioAdapter(CONFIG);
      await expect(adapter.initialize({})).rejects.toThrow(EngineRefusedError);
      expect(adapter.getStatus()).toBe(EngineStatus.FAILED);
    });
  });

  describe('sendTextMessage', () => {
    it('opens a conversation on the first send (POST /v1/inbox/conversations) and caches its id', async () => {
      const adapter = await readyAdapter();
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm1', conversationId: 'c1' } }));

      const result = await adapter.sendTextMessage('5511988887777', 'oi');

      expect(result.id).toBe('m1');
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/v1/inbox/conversations'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ accountId: 'acc-1', participantId: '5511988887777', message: 'oi', category: 'utility' }),
        }),
      );

      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm2' } }));
      await adapter.sendTextMessage('5511988887777', 'de novo');
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/v1/inbox/conversations/c1/messages'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('refuses to send before initialize() made the engine READY', async () => {
      const adapter = new ZernioAdapter(CONFIG);
      await expect(adapter.sendTextMessage('5511988887777', 'oi')).rejects.toThrow(EngineNotReadyError);
    });

    it('strips the neutral @c.us suffix before calling Zernio (participantId is a bare phone number)', async () => {
      const adapter = await readyAdapter();
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm1', conversationId: 'c1' } }));

      await adapter.sendTextMessage('5511988887777@c.us', 'oi');

      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/v1/inbox/conversations'),
        expect.objectContaining({
          body: JSON.stringify({ accountId: 'acc-1', participantId: '5511988887777', message: 'oi', category: 'utility' }),
        }),
      );
    });
  });

  describe('media sends', () => {
    it('passes a caller-supplied http(s) URL straight through as attachmentUrl, opening the conversation with the caption', async () => {
      const adapter = await readyAdapter();
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm1', conversationId: 'c1' } }));
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm2' } }));

      await adapter.sendImageMessage('5511988887777', {
        mimetype: 'image/jpeg',
        data: 'https://example.com/pic.jpg',
        caption: 'olha isso',
      });

      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('/v1/inbox/conversations'),
        expect.objectContaining({ method: 'POST' }),
      );
      expect(fetchMock).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('/v1/inbox/conversations/c1/messages'),
        expect.objectContaining({
          body: JSON.stringify({
            accountId: 'acc-1',
            category: undefined,
            attachmentUrl: 'https://example.com/pic.jpg',
            attachmentType: 'image',
          }),
        }),
      );
    });

    it('uploads base64 media via /v1/media/upload-direct before sending it as an attachment', async () => {
      const adapter = await readyAdapter();
      fetchMock.mockResolvedValueOnce(jsonResponse({ url: 'https://zernio.com/files/abc.png' }));
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm1', conversationId: 'c1' } }));
      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm2' } }));

      await adapter.sendDocumentMessage('5511988887777', {
        mimetype: 'application/pdf',
        data: Buffer.from('hello').toString('base64'),
        filename: 'contrato.pdf',
        caption: 'segue o contrato',
      });

      expect(fetchMock).toHaveBeenNthCalledWith(2, expect.stringContaining('/v1/media/upload-direct'), expect.anything());
    });

    it('refuses a caption-less media send to a chat with no conversation yet, rather than silently dropping it', async () => {
      const adapter = await readyAdapter();
      fetchMock.mockResolvedValueOnce(jsonResponse({ url: 'https://zernio.com/files/abc.png' }));

      await expect(adapter.sendImageMessage('5511988887777', { mimetype: 'image/png', data: 'aGVsbG8=' })).rejects.toThrow(
        EngineRefusedError,
      );
    });
  });

  describe('handleInboundWebhookMessage', () => {
    it('maps a message.received payload to the neutral IncomingMessage shape and calls onMessage', async () => {
      const onMessage = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessage });

      adapter.handleInboundWebhookMessage({
        id: 'evt_1',
        event: 'message.received',
        message: {
          id: 'wamid_1',
          conversation_id: 'conv_1',
          platform: 'whatsapp',
          platform_message_id: 'wamid_1',
          text: 'oi, tudo bem?',
          sender: { phone: '+5511988887777' },
          sent_at: 1700000000,
        },
      });

      expect(onMessage).toHaveBeenCalledTimes(1);
      const [message] = onMessage.mock.calls[0];
      expect(message).toMatchObject({
        id: 'wamid_1',
        from: '5511988887777@c.us',
        to: '551149169556@c.us',
        chatId: '5511988887777@c.us',
        body: 'oi, tudo bem?',
        type: 'text',
        timestamp: 1700000000,
        fromMe: false,
        isGroup: false,
        kind: 'individual',
      });
    });

    it('caches the conversation id from the inbound payload so a reply reuses it instead of opening a new one', async () => {
      const adapter = await readyAdapter();
      adapter.handleInboundWebhookMessage({
        message: { conversation_id: 'conv_cached', sender: { phone: '5511988887777' }, text: 'oi' },
      });

      fetchMock.mockResolvedValueOnce(jsonResponse({ data: { messageId: 'm1' } }));
      await adapter.sendTextMessage('5511988887777@c.us', 'resposta');

      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/v1/inbox/conversations/conv_cached/messages'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ accountId: 'acc-1', message: 'resposta' }),
        }),
      );
    });

    it('drops a payload with no identifiable sender, without calling onMessage', async () => {
      const onMessage = jest.fn();
      fetchMock.mockResolvedValueOnce(jsonResponse({ phone: { display_phone_number: '+5511999999999' } }));
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessage });
      adapter.handleInboundWebhookMessage({ message: { text: 'sem remetente' } });
      expect(onMessage).not.toHaveBeenCalled();
    });

    it('drops a payload whose accountId names a different Zernio account than this session (cross-tenant guard)', async () => {
      const onMessage = jest.fn();
      fetchMock.mockResolvedValueOnce(jsonResponse({ phone: { display_phone_number: '+5511999999999' } }));
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessage });
      adapter.handleInboundWebhookMessage({
        accountId: 'some-other-account',
        message: { sender: { phone: '5511988887777' }, text: 'oi' },
      });
      expect(onMessage).not.toHaveBeenCalled();
    });

    it('accepts a payload that names no accountId at all (not every Zernio payload shape is confirmed to carry one)', async () => {
      const onMessage = jest.fn();
      fetchMock.mockResolvedValueOnce(jsonResponse({ phone: { display_phone_number: '+5511999999999' } }));
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessage });
      adapter.handleInboundWebhookMessage({ message: { sender: { phone: '5511988887777' }, text: 'oi' } });
      expect(onMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('handleInboundWebhookStatus', () => {
    it.each([
      ['message.delivered', 'delivered'],
      ['message.read', 'read'],
      ['message.played', 'read'],
      ['message.failed', 'failed'],
    ] as const)('maps a %s event to the neutral status %s and calls onMessageAck', async (event, status) => {
      const onMessageAck = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessageAck });

      adapter.handleInboundWebhookStatus({
        id: 'evt_1',
        event,
        message: { platformMessageId: 'wamid.abc123' },
        conversation: { participantId: '5585999998888' },
      });

      expect(onMessageAck).toHaveBeenCalledWith('wamid.abc123', status, '5585999998888@c.us');
    });

    it('prefers platformMessageId over the internal message id, matching what sendTextMessage returned', async () => {
      const onMessageAck = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessageAck });

      adapter.handleInboundWebhookStatus({
        event: 'message.read',
        message: { id: 'internal_zernio_id', platformMessageId: 'wamid.the-real-one' },
        conversation: { participantId: '5585999998888' },
      });

      expect(onMessageAck).toHaveBeenCalledWith('wamid.the-real-one', 'read', '5585999998888@c.us');
    });

    it('ignores message.held: no neutral DeliveryStatus maps to it, and it is never subscribed to anyway', async () => {
      const onMessageAck = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessageAck });

      adapter.handleInboundWebhookStatus({ event: 'message.held', message: { platformMessageId: 'wamid.abc' } });

      expect(onMessageAck).not.toHaveBeenCalled();
    });

    it('drops a status event with no identifiable message id, without calling onMessageAck', async () => {
      const onMessageAck = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessageAck });

      adapter.handleInboundWebhookStatus({ event: 'message.delivered', message: {} });

      expect(onMessageAck).not.toHaveBeenCalled();
    });

    it('still calls onMessageAck with an undefined chatId when the conversation names no participant', async () => {
      const onMessageAck = jest.fn();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ phone: { display_phone_number: '+55 11 4916-9556', verified_name: 'Atendimento' } }),
      );
      const adapter = new ZernioAdapter(CONFIG);
      await adapter.initialize({ onMessageAck });

      adapter.handleInboundWebhookStatus({ event: 'message.delivered', message: { platformMessageId: 'wamid.abc' } });

      expect(onMessageAck).toHaveBeenCalledWith('wamid.abc', 'delivered', undefined);
    });
  });

  describe('unsupported surface', () => {
    it.each(['createGroup', 'sendPollMessage', 'postTextStatus', 'getCatalog', 'getLabels', 'subscribeToChannel'] as const)(
      '%s throws EngineNotSupportedError',
      async method => {
        const adapter = await readyAdapter();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await expect((adapter as any)[method]()).rejects.toThrow(EngineNotSupportedError);
      },
    );
  });
});
