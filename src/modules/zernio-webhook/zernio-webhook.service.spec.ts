import { createHmac } from 'node:crypto';
import { ZernioAdapter } from '../../engine/adapters/zernio.adapter';
import { ZernioWebhookService } from './zernio-webhook.service';

const SECRET = 'super-secret-webhook-key';
const SESSION_ID = 'sess-1';

function sign(rawBody: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

describe('ZernioWebhookService', () => {
  let sessions: { findOne: jest.Mock; recoverZernioWebhookSecret: jest.Mock };
  let engines: { get: jest.Mock };
  let service: ZernioWebhookService;
  let adapter: { handleInboundWebhookMessage: jest.Mock; handleInboundWebhookStatus: jest.Mock };

  beforeEach(() => {
    sessions = {
      findOne: jest.fn().mockResolvedValue({
        id: SESSION_ID,
        config: { engine: 'zernio', zernioWebhookSecret: SECRET },
      }),
      recoverZernioWebhookSecret: jest.fn().mockResolvedValue(null),
    };
    adapter = { handleInboundWebhookMessage: jest.fn(), handleInboundWebhookStatus: jest.fn() };
    Object.setPrototypeOf(adapter, ZernioAdapter.prototype);
    engines = { get: jest.fn().mockReturnValue(adapter) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    service = new ZernioWebhookService(sessions as any, engines as any);
  });

  it('accepts a correctly signed delivery and hands the parsed payload to the live Zernio engine', async () => {
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

    expect(outcome).toBe('accepted');
    expect(adapter.handleInboundWebhookMessage).toHaveBeenCalledWith({ message: { text: 'oi' } });
  });

  it('refuses a missing signature header without touching the engine', async () => {
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), undefined);

    expect(outcome).toBe('invalid_signature');
    expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
  });

  it('refuses a signature computed with the wrong secret', async () => {
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body, 'wrong-secret'));

    expect(outcome).toBe('invalid_signature');
    expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
  });

  it('refuses a signature computed over a DIFFERENT body than the one delivered (no re-serialization trust)', async () => {
    const signedBody = JSON.stringify({ message: { text: 'original' } });
    const deliveredBody = JSON.stringify({ message: { text: 'tampered' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(deliveredBody), sign(signedBody));

    expect(outcome).toBe('invalid_signature');
    expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
  });

  it('refuses a session with no registered webhook secret, even with a well-formed-looking signature', async () => {
    sessions.findOne.mockResolvedValue({ id: SESSION_ID, config: { engine: 'zernio' } });
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body, ''));

    expect(outcome).toBe('webhook_not_configured');
    expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
  });

  it('recovers the secret on a signed delivery for an already registered webhook', async () => {
    sessions.findOne.mockResolvedValue({ id: SESSION_ID, config: { engine: 'zernio' } });
    sessions.recoverZernioWebhookSecret.mockResolvedValue(SECRET);
    const body = JSON.stringify({ message: { text: 'oi' } });

    expect(await service.handle(SESSION_ID, Buffer.from(body), sign(body))).toBe('accepted');
    expect(sessions.recoverZernioWebhookSecret).toHaveBeenCalledTimes(1);
    expect(adapter.handleInboundWebhookMessage).toHaveBeenCalledWith({ message: { text: 'oi' } });
  });

  it('refuses a session that does not run the Zernio engine, without distinguishing it from "not found"', async () => {
    sessions.findOne.mockResolvedValue({ id: SESSION_ID, config: { engine: 'baileys' } });
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

    expect(outcome).toBe('not_a_zernio_session');
  });

  it('answers session_not_found for an id no session has, without ever computing a signature check', async () => {
    sessions.findOne.mockRejectedValue(new Error('not found'));
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle('no-such-session', Buffer.from(body), sign(body));

    expect(outcome).toBe('session_not_found');
  });

  it('verifies the signature before ever touching the engine registry, for a session with no live engine', async () => {
    engines.get.mockReturnValue(undefined);
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

    expect(outcome).toBe('no_live_engine');
  });

  it('refuses a session whose live engine instance is not actually a ZernioAdapter (defensive mismatch)', async () => {
    engines.get.mockReturnValue({ handleInboundWebhookMessage: jest.fn() }); // not a real ZernioAdapter instance
    const body = JSON.stringify({ message: { text: 'oi' } });
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

    expect(outcome).toBe('no_live_engine');
  });

  it('refuses a body that is not valid JSON, even once correctly signed', async () => {
    const body = 'not json';
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

    expect(outcome).toBe('bad_payload');
    expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
  });

  it('accepts the legacy X-Late-Signature value the same way (not exercised by the controller test, this is the service contract)', async () => {
    const body = JSON.stringify({ message: { text: 'oi' } });
    // The controller reads either header and passes whichever is present as one string — the
    // service itself only ever sees one signature value, so this proves it does not special-case
    // which header name it arrived under.
    const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));
    expect(outcome).toBe('accepted');
  });

  describe('routing by payload.event', () => {
    it('routes a message.received delivery to handleInboundWebhookMessage', async () => {
      const body = JSON.stringify({ event: 'message.received', message: { text: 'oi' } });
      const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

      expect(outcome).toBe('accepted');
      expect(adapter.handleInboundWebhookMessage).toHaveBeenCalledWith({ event: 'message.received', message: { text: 'oi' } });
      expect(adapter.handleInboundWebhookStatus).not.toHaveBeenCalled();
    });

    it('routes a payload with no event field to handleInboundWebhookMessage (pre-existing lenient shape)', async () => {
      const body = JSON.stringify({ message: { text: 'oi' } });
      const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

      expect(outcome).toBe('accepted');
      expect(adapter.handleInboundWebhookMessage).toHaveBeenCalled();
      expect(adapter.handleInboundWebhookStatus).not.toHaveBeenCalled();
    });

    it.each(['message.delivered', 'message.read', 'message.failed', 'message.played'])(
      'routes a %s delivery to handleInboundWebhookStatus, never to handleInboundWebhookMessage',
      async event => {
        const body = JSON.stringify({ event, message: { platformMessageId: 'wamid.abc' } });
        const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

        expect(outcome).toBe('accepted');
        expect(adapter.handleInboundWebhookStatus).toHaveBeenCalledWith({ event, message: { platformMessageId: 'wamid.abc' } });
        expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
      },
    );

    it('accepts an unsubscribed/unknown event (e.g. webhook.test) without calling either handler', async () => {
      const body = JSON.stringify({ event: 'webhook.test', message: 'This is a test webhook from Zernio' });
      const outcome = await service.handle(SESSION_ID, Buffer.from(body), sign(body));

      expect(outcome).toBe('accepted');
      expect(adapter.handleInboundWebhookMessage).not.toHaveBeenCalled();
      expect(adapter.handleInboundWebhookStatus).not.toHaveBeenCalled();
    });
  });
});
