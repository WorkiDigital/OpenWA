import type { IncomingMessage } from '../interfaces/whatsapp-engine.interface';
import { ZernioAdapter } from './zernio.adapter';

const CONFIG = { sessionId: 'sess-1', accountId: 'acc-1', apiKey: 'key-1' };

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, statusText: 'x', text: () => Promise.resolve(JSON.stringify(body)) } as unknown as Response;
}

describe('ZernioAdapter.syncHistory', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  async function readyAdapter(onMessage: (message: IncomingMessage) => void): Promise<ZernioAdapter> {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ phone: { display_phone_number: '+5511999999999', verified_name: 'Atendimento' } }),
    );
    const adapter = new ZernioAdapter(CONFIG);
    await adapter.initialize({ onMessage });
    return adapter;
  }

  it('walks one conversation page and one message page, mapping direction to fromMe', async () => {
    const onMessage = jest.fn();
    const adapter = await readyAdapter(onMessage);

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          data: [{ id: 'conv-1', participantId: '5585999998888' }],
          pagination: { hasMore: false, nextCursor: null },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          messages: [
            { id: 'wamid.in', message: 'Oii', direction: 'incoming', createdAt: '2026-01-01T00:00:00Z' },
            { id: 'wamid.out', message: 'Olá', direction: 'outgoing', createdAt: '2026-01-01T00:01:00Z' },
          ],
          pagination: { hasMore: false, nextCursor: null },
        }),
      );

    const result = await adapter.syncHistory();

    expect(result).toEqual({ conversations: 1, messages: 2, truncated: false });
    expect(onMessage).toHaveBeenCalledTimes(2);
    expect(onMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'wamid.in', fromMe: false, from: '5585999998888@c.us', to: '5511999999999@c.us', body: 'Oii' }),
    );
    expect(onMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'wamid.out', fromMe: true, from: '5511999999999@c.us', to: '5585999998888@c.us', body: 'Olá' }),
    );
  });

  it('follows conversation and message pagination across multiple pages', async () => {
    const onMessage = jest.fn();
    const adapter = await readyAdapter(onMessage);

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ id: 'conv-1', participantId: '5585999998888' }], pagination: { hasMore: true, nextCursor: 'c2' } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          messages: [{ id: 'm1', message: 'a', direction: 'incoming', createdAt: '2026-01-01T00:00:00Z' }],
          pagination: { hasMore: true, nextCursor: 'mc2' },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          messages: [{ id: 'm2', message: 'b', direction: 'incoming', createdAt: '2026-01-01T00:01:00Z' }],
          pagination: { hasMore: false, nextCursor: null },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ id: 'conv-2', participantId: '5585999997777' }], pagination: { hasMore: false, nextCursor: null } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          messages: [{ id: 'm3', message: 'c', direction: 'outgoing', createdAt: '2026-01-01T00:02:00Z' }],
          pagination: { hasMore: false, nextCursor: null },
        }),
      );

    const result = await adapter.syncHistory();

    expect(result).toEqual({ conversations: 2, messages: 3, truncated: false });
    expect(onMessage).toHaveBeenCalledTimes(3);
  });

  it('skips a conversation with no identifiable participant, without throwing', async () => {
    const onMessage = jest.fn();
    const adapter = await readyAdapter(onMessage);

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: [{ id: 'conv-1', participantId: null }], pagination: { hasMore: false, nextCursor: null } }),
    );

    const result = await adapter.syncHistory();

    expect(result).toEqual({ conversations: 1, messages: 0, truncated: false });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('stops at the message safety cap and reports truncated', async () => {
    const onMessage = jest.fn();
    const adapter = await readyAdapter(onMessage);

    const bigPage = Array.from({ length: 100 }, (_, i) => ({
      id: `m${i}`,
      message: 'x',
      direction: 'incoming' as const,
      createdAt: '2026-01-01T00:00:00Z',
    }));

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: [{ id: 'conv-1', participantId: '5585999998888' }], pagination: { hasMore: false, nextCursor: null } }),
    );
    // 21 pages of 100 messages each would be 2100, past the 2000 cap — the walk must stop partway
    // through and never call fetch for a 21st page.
    for (let i = 0; i < 21; i++) {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ messages: bigPage, pagination: { hasMore: true, nextCursor: `p${i + 1}` } }),
      );
    }

    const result = await adapter.syncHistory();

    expect(result.truncated).toBe(true);
    expect(result.messages).toBeLessThanOrEqual(2000);
    expect(onMessage).toHaveBeenCalledTimes(result.messages);
  });
});
