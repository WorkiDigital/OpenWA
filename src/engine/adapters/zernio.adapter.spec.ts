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
