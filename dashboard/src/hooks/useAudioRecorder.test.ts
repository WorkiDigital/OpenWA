// `MediaRecorder` and `getUserMedia` don't exist in jsdom, so every test stubs them: a fake stream
// whose tracks record whether `stop()` was called (the thing a mic leak would skip), and a fake
// recorder that hands back one data chunk and fires `onstop` the way a real one does.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { useAudioRecorder as useAudioRecorderFn } from './useAudioRecorder.ts';

type RTL = typeof import('@testing-library/react');

let rtl: RTL;
let useAudioRecorder: typeof useAudioRecorderFn;

interface FakeTrack {
  stopped: boolean;
  onended: (() => void) | null;
  stop(): void;
}

function makeTrack(): FakeTrack {
  const track: FakeTrack = { stopped: false, onended: null, stop: () => (track.stopped = true) };
  return track;
}

function makeStream(track: FakeTrack) {
  return { getTracks: () => [track], getAudioTracks: () => [track] };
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
    this.ondataavailable?.({ data: new Blob(['take'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let getUserMediaResult: 'allow' | 'deny' = 'allow';
let lastTrack: FakeTrack | null = null;

before(async () => {
  const { installJsdomGlobals } = await import('../test-helpers/jsdom.ts');
  await installJsdomGlobals();
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: () => {
        if (getUserMediaResult === 'deny') return Promise.reject(new Error('Permission denied'));
        lastTrack = makeTrack();
        return Promise.resolve(makeStream(lastTrack));
      },
    },
  });
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeMediaRecorder;
  rtl = await import('@testing-library/react');
  ({ useAudioRecorder } = await import('./useAudioRecorder.ts'));
});

afterEach(() => {
  rtl.cleanup();
  getUserMediaResult = 'allow';
  lastTrack = null;
});

test('idle until start() is called', () => {
  const { result } = rtl.renderHook(() => useAudioRecorder());
  assert.equal(result.current.status, 'idle');
  assert.equal(result.current.recording, null);
});

test('a denied microphone surfaces a permission error and releases nothing it never held', async () => {
  getUserMediaResult = 'deny';
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  assert.equal(result.current.status, 'error');
  assert.equal(result.current.error, 'permission');
  assert.equal(result.current.recording, null);
});

test('no MediaRecorder in this browser reports unsupported, not permission', async () => {
  const saved = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = undefined;
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  assert.equal(result.current.status, 'error');
  assert.equal(result.current.error, 'unsupported');
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = saved;
});

test('start then stop stages a recording with the recorder\'s own mimetype', async () => {
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  assert.equal(result.current.status, 'recording');

  rtl.act(() => result.current.stop());
  assert.equal(result.current.status, 'recorded');
  assert.ok(result.current.recording);
  assert.equal(result.current.recording?.mimetype, 'audio/webm;codecs=opus');
  assert.ok(result.current.recording!.blob.size > 0);
  assert.equal(typeof result.current.recording?.durationSeconds, 'number');
});

test('stop() releases the microphone track', async () => {
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  const track = lastTrack;
  assert.ok(track);
  assert.equal(track!.stopped, false);
  rtl.act(() => result.current.stop());
  assert.equal(track!.stopped, true);
});

test('cancel() while recording discards the take instead of staging it', async () => {
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  const track = lastTrack;
  rtl.act(() => result.current.cancel());
  assert.equal(result.current.status, 'idle');
  assert.equal(result.current.recording, null);
  assert.equal(track!.stopped, true, 'cancel must still release the mic');
});

test('discard() drops a staged recording and returns to idle', async () => {
  const { result } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  rtl.act(() => result.current.stop());
  assert.equal(result.current.status, 'recorded');
  rtl.act(() => result.current.discard());
  assert.equal(result.current.status, 'idle');
  assert.equal(result.current.recording, null);
});

test('unmounting mid-recording releases the microphone', async () => {
  const { result, unmount } = rtl.renderHook(() => useAudioRecorder());
  await rtl.act(async () => {
    await result.current.start();
  });
  const track = lastTrack;
  assert.equal(track!.stopped, false);
  unmount();
  assert.equal(track!.stopped, true);
});
