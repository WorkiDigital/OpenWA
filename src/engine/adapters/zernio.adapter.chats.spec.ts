import { EngineNotReadyError } from '../../common/errors/engine-not-ready.error';
import type { StoredChatPreviewSource } from './baileys-stored-chat-previews.service';
import { ZernioAdapter } from './zernio.adapter';

const CONFIG = { sessionId: 'sess-1', accountId: 'acc-1', apiKey: 'key-1' };

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, statusText: 'x', text: () => Promise.resolve(JSON.stringify(body)) } as unknown as Response;
}

function fakeStore(latestPerChat: StoredChatPreviewSource['latestPerChat']): StoredChatPreviewSource {
  return { latestPerChat };
}

async function readyAdapter(store?: StoredChatPreviewSource): Promise<ZernioAdapter> {
  const fetchMock = jest.fn().mockResolvedValueOnce(
    jsonResponse({ phone: { display_phone_number: '+5511999999999', verified_name: 'Atendimento' } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  const adapter = new ZernioAdapter(CONFIG, store);
  await adapter.initialize({});
  return adapter;
}

describe('ZernioAdapter.getChats', () => {
  it('answers an empty list with no StoredChatPreviewSource wired in', async () => {
    const adapter = await readyAdapter(undefined);
    await expect(adapter.getChats()).resolves.toEqual([]);
  });

  it('answers an empty list when the session has no stored message yet', async () => {
    const latestPerChat = jest.fn().mockResolvedValue([]);
    const adapter = await readyAdapter(fakeStore(latestPerChat));
    await expect(adapter.getChats()).resolves.toEqual([]);
    expect(latestPerChat).toHaveBeenCalledWith('sess-1', ['5511999999999@c.us', '5511999999999'], 0);
  });

  it('maps a stored preview into a ChatSummary, never asking Zernio for it', async () => {
    const latestPerChat = jest.fn().mockResolvedValue([
      {
        chatId: '5585999998888@c.us',
        id: 'wamid.abc',
        fromMe: false,
        timestamp: 1700000000,
        body: 'Oii',
        type: 'text',
        name: 'Herickson',
      },
    ]);
    const adapter = await readyAdapter(fakeStore(latestPerChat));
    const chats = await adapter.getChats();
    expect(chats).toEqual([
      {
        id: '5585999998888@c.us',
        name: 'Herickson',
        isGroup: false,
        kind: 'individual',
        unreadCount: 0,
        timestamp: 1700000000,
        lastMessage: 'Oii',
        lastMessageType: 'text',
        archived: false,
        pinned: false,
        muted: false,
      },
    ]);
  });

  it('falls back to the phone digits as a name when the store has none', async () => {
    const latestPerChat = jest.fn().mockResolvedValue([
      { chatId: '5585999998888@c.us', id: 'wamid.abc', fromMe: true, timestamp: 1700000000 },
    ]);
    const adapter = await readyAdapter(fakeStore(latestPerChat));
    const [chat] = await adapter.getChats();
    expect(chat.name).toBe('5585999998888');
    expect(chat.lastMessage).toBeUndefined();
  });

  it('rejects with EngineNotReadyError before initialize() has reached READY', async () => {
    const adapter = new ZernioAdapter(CONFIG, fakeStore(jest.fn()));
    await expect(adapter.getChats()).rejects.toThrow(EngineNotReadyError);
  });
});

describe('ZernioAdapter.getNumberId', () => {
  it('normalizes a formatted number to the neutral chat id', async () => {
    const adapter = await readyAdapter();
    await expect(adapter.getNumberId('+55 (85) 99999-8888')).resolves.toBe('5585999998888@c.us');
  });

  it('is idempotent on a number that already carries the neutral suffix', async () => {
    const adapter = await readyAdapter();
    await expect(adapter.getNumberId('5585999998888@c.us')).resolves.toBe('5585999998888@c.us');
  });

  it('answers null for too few digits to be a real number', async () => {
    const adapter = await readyAdapter();
    await expect(adapter.getNumberId('123')).resolves.toBeNull();
  });

  it('never calls out to Zernio: it is pure normalization', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(
      jsonResponse({ phone: { display_phone_number: '+5511999999999', verified_name: 'Atendimento' } }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const adapter = new ZernioAdapter(CONFIG);
    await adapter.initialize({});
    fetchMock.mockClear();
    await adapter.getNumberId('+5585999998888');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects with EngineNotReadyError before initialize() has reached READY', async () => {
    const adapter = new ZernioAdapter(CONFIG);
    await expect(adapter.getNumberId('5585999998888')).rejects.toThrow(EngineNotReadyError);
  });
});
