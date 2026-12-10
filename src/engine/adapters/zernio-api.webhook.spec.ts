import { createWebhookSettings, listWebhookSettings } from './zernio-api';

describe('Zernio webhook API response', () => {
  const originalFetch = global.fetch;

  afterEach(() => { global.fetch = originalFetch; });

  it('accepts the _id field returned by Zernio and lists the same webhook for recovery', async () => {
    const record = { _id: 'webhook-1', url: 'https://example.com/api/zernio-webhook/session-1', secret: 'secret-1', isActive: true };
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ webhook: record }) })
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ webhooks: [record] }) }) as typeof fetch;

    await expect(createWebhookSettings({ apiKey: 'test-key' }, {
      name: 'openwa-test', url: record.url, secret: record.secret, events: ['message.received'],
    })).resolves.toEqual({ id: 'webhook-1' });
    await expect(listWebhookSettings({ apiKey: 'test-key' })).resolves.toEqual([
      { id: 'webhook-1', url: record.url, secret: record.secret, isActive: true },
    ]);
  });
});
