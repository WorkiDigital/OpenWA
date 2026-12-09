// The mic button replaces Send only while the field is truly empty and nothing is attached; pressing it
// walks the composer through recording -> preview -> send, converting the take server-side to Ogg/Opus
// (via POST .../media/convert/voice) before posting it to send-audio with ptt: true — the one path that
// renders a playable WhatsApp mic bubble (see src/modules/message/dto/send-message.dto.ts). `MediaRecorder`
// and `getUserMedia` don't exist in jsdom, so both are stubbed the same way src/hooks/useAudioRecorder.test.ts
// stubs them.
import '../../test-helpers/register-hooks.ts';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState, type ReactNode } from 'react';
import type { Chat } from '../../services/api.ts';
import type { ChatMessageView } from '../../utils/chatMessages.ts';
import type { StagedAttachment } from './ChatComposer.tsx';

let rtl: typeof import('@testing-library/react');
let ChatComposer: (typeof import('./ChatComposer.tsx'))['default'];
let wrap: (children: ReactNode) => ReactNode;
let queryClient: import('@tanstack/react-query').QueryClient;

const chat: Chat = {
  id: 'alice@c.us',
  name: 'Alice',
  isGroup: false,
  kind: 'individual',
  unreadCount: 0,
  timestamp: 0,
  archived: false,
  pinned: false,
  muted: false,
};

const DEADLINE = { timeout: 10_000 };
const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

interface FakeTrack {
  stopped: boolean;
  onended: (() => void) | null;
  stop(): void;
}
function makeTrack(): FakeTrack {
  const track: FakeTrack = { stopped: false, onended: null, stop: () => (track.stopped = true) };
  return track;
}

class FakeMediaRecorder {
  static isTypeSupported(type: string): boolean {
    return type === 'audio/webm;codecs=opus';
  }
  mimeType: string;
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(stream: unknown, options?: { mimeType?: string }) {
    void stream;
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    // jsdom's FileReader (which blobToBase64 in ChatComposer uses) brand-checks against its OWN Blob
    // class, not the one Node exposes as the bare global `Blob` — window.Blob is the one it accepts.
    this.ondataavailable?.({ data: new window.Blob(['take'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let convertCalls: unknown[] = [];
let sendAudioCalls: unknown[] = [];
let convertFails = false;

before(async () => {
  const { installJsdomGlobals } = await import('../../test-helpers/jsdom.ts');
  await installJsdomGlobals();
  // Node's own global `Blob` survives the jsdom install (installJsdomGlobals skips a key that already
  // exists), so useAudioRecorder's `new Blob(...)` would build one jsdom's FileReader brand-checks and
  // refuses — window.Blob is the one jsdom's own APIs (FileReader included) actually accept.
  (globalThis as { Blob: typeof Blob }).Blob = window.Blob as unknown as typeof Blob;
  // Node's own URL.createObjectURL only accepts Node's own Blob — the preview <audio> element's src
  // is irrelevant to what these tests assert, so object URLs are stubbed rather than chasing a second
  // cross-realm Blob mismatch purely of this dual-global test harness's making.
  URL.createObjectURL = (() => 'blob:mock-url') as typeof URL.createObjectURL;
  URL.revokeObjectURL = () => undefined;
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => Promise.resolve({ getTracks: () => [makeTrack()], getAudioTracks: () => [makeTrack()] }) },
  });
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeMediaRecorder;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost').pathname;
    if (path.includes('/templates')) return Promise.resolve(json([]));
    if (path.endsWith('/media/convert/voice')) {
      convertCalls.push(JSON.parse(String(init?.body ?? '{}')));
      if (convertFails) return Promise.resolve(json({ message: 'conversion failed' }, 503));
      return Promise.resolve(json({ base64: 'Y29udmVydGVk', mimetype: 'audio/ogg; codecs=opus', bytes: 9 }));
    }
    if (path.endsWith('/messages/send-audio')) {
      sendAudioCalls.push(JSON.parse(String(init?.body ?? '{}')));
      return Promise.resolve(json({ messageId: 'wa-1', timestamp: 1 }));
    }
    return Promise.resolve(json({ message: `unstubbed ${path}` }, 404));
  }) as typeof fetch;

  const { i18nReady } = await import('../../i18n/index.ts');
  await i18nReady;
  rtl = await import('@testing-library/react');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { ToastProvider } = await import('../Toast.tsx');
  const { RoleContext } = await import('../../hooks/useRole.tsx');
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  const role = {
    role: 'admin' as const,
    setRole: () => undefined,
    isAdmin: true,
    isOperator: false,
    isViewer: false,
    canWrite: true,
    engineType: null,
    setEngineType: () => undefined,
    scoped: false,
    setScoped: () => undefined,
  };
  wrap = children =>
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleContext.Provider, { value: role }, createElement(ToastProvider, null, children)),
    );
  ({ default: ChatComposer } = await import('./ChatComposer.tsx'));
});

afterEach(async () => {
  await rtl.waitFor(() => assert.equal(queryClient.isFetching(), 0));
  rtl.cleanup();
  queryClient.clear();
  convertCalls = [];
  sendAudioCalls = [];
  convertFails = false;
});

after(() => {
  rtl.cleanup();
  queryClient.clear();
});

function Harness() {
  const [messageInput, setMessageInput] = useState('');
  const [attachment, setAttachment] = useState<StagedAttachment | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessageView | null>(null);
  return createElement(ChatComposer, {
    selectedSessionId: 'sess-1',
    activeChat: chat,
    replyingTo,
    setReplyingTo,
    onMessageAppended: () => undefined,
    onSent: () => undefined,
    messageInput,
    setMessageInput,
    attachment,
    setAttachment,
    previewUrl,
    setPreviewUrl,
  });
}

function render() {
  rtl.render(wrap(createElement(Harness)));
}

const field = (): HTMLTextAreaElement => document.querySelector('.message-text-input') as HTMLTextAreaElement;
const micButton = () => rtl.screen.queryByRole('button', { name: 'Record a voice message' });
const sendButton = () => rtl.screen.queryByRole('button', { name: 'Send' });

test('the mic button shows only while the field is empty, and Send takes its place once there is text', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  assert.equal(sendButton(), null);

  rtl.fireEvent.change(field(), { target: { value: 'hi' } });
  assert.equal(micButton(), null);
  assert.ok(sendButton());

  rtl.fireEvent.change(field(), { target: { value: '' } });
  assert.ok(micButton());
});

test('pressing the mic starts a live recording with cancel and stop controls', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => {
    rtl.fireEvent.click(micButton()!);
  });
  await rtl.waitFor(() => assert.ok(document.querySelector('.voice-recorder-bar')), DEADLINE);
  assert.ok(rtl.screen.getByRole('button', { name: 'Cancel recording' }));
  assert.ok(rtl.screen.getByRole('button', { name: 'Stop recording' }));
  assert.match(document.querySelector('.voice-recorder-indicator')?.textContent ?? '', /Recording/);
});

test('cancelling a live recording drops it and returns to the idle composer', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => rtl.fireEvent.click(micButton()!));
  await rtl.waitFor(() => assert.ok(document.querySelector('.voice-recorder-bar')), DEADLINE);

  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Cancel recording' }));
  assert.equal(document.querySelector('.voice-recorder-bar'), null);
  assert.ok(micButton());
});

test('stopping moves to a preview with play, discard and send controls', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => rtl.fireEvent.click(micButton()!));
  await rtl.waitFor(() => assert.ok(rtl.screen.getByRole('button', { name: 'Stop recording' })), DEADLINE);

  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Stop recording' }));
  assert.ok(document.querySelector('.voice-recorder-preview'));
  assert.ok(rtl.screen.getByRole('button', { name: 'Discard recording' }));
  assert.ok(rtl.screen.getByRole('button', { name: 'Play' }));
  assert.ok(rtl.screen.getByRole('button', { name: 'Send voice message' }));
});

test('discarding a preview drops the take and returns to the idle composer', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => rtl.fireEvent.click(micButton()!));
  await rtl.waitFor(() => assert.ok(rtl.screen.getByRole('button', { name: 'Stop recording' })), DEADLINE);
  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Stop recording' }));

  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Discard recording' }));
  assert.equal(document.querySelector('.voice-recorder-preview'), null);
  assert.ok(micButton());
});

test('sending a recording converts it to Ogg/Opus first, then posts send-audio with ptt: true', async () => {
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => rtl.fireEvent.click(micButton()!));
  await rtl.waitFor(() => assert.ok(rtl.screen.getByRole('button', { name: 'Stop recording' })), DEADLINE);
  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Stop recording' }));

  await rtl.act(async () => {
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Send voice message' }));
  });

  await rtl.waitFor(() => assert.equal(sendAudioCalls.length, 1), DEADLINE);
  assert.equal(convertCalls.length, 1);
  assert.equal((sendAudioCalls[0] as { ptt?: boolean }).ptt, true);
  assert.equal((sendAudioCalls[0] as { mimetype?: string }).mimetype, 'audio/ogg; codecs=opus');
  assert.equal((sendAudioCalls[0] as { base64?: string }).base64, 'Y29udmVydGVk');
  // Back to the ordinary composer: the preview is gone and the mic is offered again.
  await rtl.waitFor(() => assert.ok(micButton()), DEADLINE);
  assert.equal(document.querySelector('.voice-recorder-preview'), null);
});

test('a conversion failure leaves the take staged so the operator can retry or discard it', async () => {
  convertFails = true;
  render();
  await rtl.waitFor(() => assert.ok(micButton()));
  await rtl.act(async () => rtl.fireEvent.click(micButton()!));
  await rtl.waitFor(() => assert.ok(rtl.screen.getByRole('button', { name: 'Stop recording' })), DEADLINE);
  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Stop recording' }));

  await rtl.act(async () => {
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Send voice message' }));
  });

  await rtl.waitFor(() => assert.equal(convertCalls.length, 1), DEADLINE);
  assert.equal(sendAudioCalls.length, 0, 'a failed conversion must never reach send-audio');
  // The preview is still there: nothing to retry from if the take vanished with the failed attempt.
  assert.ok(document.querySelector('.voice-recorder-preview'));
  assert.ok(rtl.screen.getByRole('button', { name: 'Send voice message' }));
});
