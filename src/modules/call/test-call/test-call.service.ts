import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Call, CallManager } from 'baileys-voip';
import { createLogger } from '../../../common/services/logger.service';
import { EngineRegistry } from '../../../engine/engine-registry.service';
import { userPart } from '../../../engine/identity/wa-id';
import { PCM_SAMPLE_RATE, pcmPeak, wavFile } from './pcm';
import { LiveAudio } from './live-audio';
import { CallRecorder } from './call-recorder';

/** How long the other phone may ring before the test hangs up. */
export const RING_TIMEOUT_MS = 60_000;
/** How long an answered test lasts at most. */
export const TALK_LIMIT_MS = 600_000;
/** The most of the other side's audio one answer carries (0.6 s), so playback never falls far behind. */
const MAX_AUDIO_BACKLOG_BYTES = 19_200;
/** How long the engine may take to confirm a hang-up before the test is closed without it. */
const HANGUP_GRACE_MS = 5_000;

type VoipLibrary = Pick<typeof import('baileys-voip'), 'createCallManager' | 'createAudioPlayer'>;

/** The one engine that can place a call: the Baileys adapter, through the socket it already holds. */
interface VoiceCapableEngine {
  voiceCallSocket(): Parameters<VoipLibrary['createCallManager']>[0];
}

export interface TestCallState {
  id: string;
  sessionId: string;
  number: string;
  status: 'offering' | 'ringing' | 'connecting' | 'active' | 'ended';
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  error: string | null;
  /** Seconds of the other side's audio received so far. */
  heardSeconds: number;
  /** Loudest received sample, 0..1. Above roughly 0.02 somebody spoke. */
  heardPeak: number;
  hasRecording: boolean;
}

interface RunningTest {
  state: TestCallState;
  chunks: Buffer[];
  bytes: number;
  manager?: CallManager;
  call?: Call;
  timer?: NodeJS.Timeout;
  recording?: Buffer;
  release?: () => void;
  outbound?: LiveAudio;
  recorder?: CallRecorder;
}

/**
 * Places ONE test call at a time over a session's existing WhatsApp connection, talks or plays a melody into
 * it and records both sides. Off unless CALLS_TEST_ENABLED is true. The call manager is created for the test and
 * destroyed after it, so a session that runs no test handles calls exactly as before. The recording stays in
 * memory and is replaced by the next test.
 */
@Injectable()
export class TestCallService implements OnModuleDestroy {
  private readonly logger = createLogger('TestCallService');
  private last?: RunningTest;

  constructor(private readonly engines: EngineRegistry) {}

  get enabled(): boolean {
    return process.env.CALLS_TEST_ENABLED === 'true';
  }

  /** Loaded on first use, so a gateway that never places a test loads neither the WASM engine nor WebRTC. */
  protected loadLibrary(): Promise<VoipLibrary> {
    return import('baileys-voip');
  }

  status(sessionId: string): TestCallState | null {
    return this.last?.state.sessionId === sessionId ? this.last.state : null;
  }

  recording(sessionId: string): Buffer {
    if (this.last?.state.sessionId !== sessionId || !this.last.recording) {
      throw new NotFoundException('There is no test recording for this session');
    }
    return this.last.recording;
  }

  async start(sessionId: string, number: string): Promise<TestCallState> {
    if (!this.enabled) throw new NotFoundException('Test calls are turned off');
    if (this.last && this.last.state.status !== 'ended') {
      throw new ConflictException('A test call is already in progress');
    }
    const engine = this.engines.require(sessionId);
    if (typeof (engine as Partial<VoiceCapableEngine>).voiceCallSocket !== 'function') {
      throw new BadRequestException('Only a session on the Baileys engine can place a test call');
    }
    const test: RunningTest = {
      state: {
        id: randomUUID(),
        sessionId,
        number,
        status: 'offering',
        startedAt: new Date().toISOString(),
        answeredAt: null,
        endedAt: null,
        endReason: null,
        error: null,
        heardSeconds: 0,
        heardPeak: 0,
        hasRecording: false,
      },
      chunks: [],
      bytes: 0,
    };
    // Claimed before the first await, so a second request cannot start another call meanwhile.
    const previous = this.last;
    this.last = test;
    try {
      // The id WhatsApp reports, not the typed one: a Brazilian number may be registered without its 9th digit,
      // and an offer to the typed spelling rings nowhere.
      const chatId = await engine.getNumberId(number);
      if (!chatId) throw new BadRequestException('This number is not on WhatsApp');
      test.state.number = userPart(chatId);
      const library = await this.loadLibrary();
      const socket = (engine as unknown as VoiceCapableEngine).voiceCallSocket();
      if (this.ended(test)) return test.state;
      test.manager = library.createCallManager(socket);
      test.manager.on('error', (error: unknown) => this.fail(test, error));
      const onSignal = (calls: { id: string; status: string }[]): void =>
        calls.forEach(signal => this.trace(test, `signal ${signal.status}`));
      socket.ev.on('call', onSignal);
      test.release = () => socket.ev.off('call', onSignal);
      this.trace(test, 'placing');
      const call = await test.manager.place(`${test.state.number}@s.whatsapp.net`);
      test.call = call;
      this.trace(test, 'offer sent');
      if (this.ended(test)) {
        void call.hangup().catch(() => undefined);
        return test.state;
      }
      this.follow(test, call, library);
      return test.state;
    } catch (error) {
      if (error instanceof BadRequestException) this.last = previous;
      this.fail(test, error);
      this.finish(test, 'failed');
      // Once the voice library is attached, a failure is a result of the test: the state carries its reason.
      if (test.manager) return test.state;
      throw error;
    }
  }

  async hangup(sessionId: string): Promise<TestCallState> {
    const test = this.last;
    if (!test || test.state.sessionId !== sessionId) throw new NotFoundException('There is no test call');
    await this.stop(test, 'hangup');
    return test.state;
  }

  /**
   * One round of the live conversation: takes the browser's microphone audio and answers with what the
   * other side said since `cursor` (a byte count).
   */
  audio(sessionId: string, mic: Buffer, cursor: number): { audio: Buffer; cursor: number } {
    const test = this.last;
    if (!test || test.state.sessionId !== sessionId) throw new NotFoundException('There is no test call');
    if (this.ended(test)) return { audio: Buffer.alloc(0), cursor };
    test.outbound?.push(mic);
    let skip = Math.max(cursor, test.bytes - MAX_AUDIO_BACKLOG_BYTES);
    skip -= skip % 2;
    const parts: Buffer[] = [];
    let at = test.bytes;
    for (let i = test.chunks.length - 1; i >= 0 && at > skip; i--) {
      const chunk = test.chunks[i];
      at -= chunk.length;
      parts.unshift(at < skip ? chunk.subarray(skip - at) : chunk);
    }
    return { audio: Buffer.concat(parts), cursor: test.bytes };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.last) await this.stop(this.last, 'shutdown');
  }

  private ended(test: RunningTest): boolean {
    return test.state.status === 'ended';
  }

  private follow(test: RunningTest, call: Call, library: VoipLibrary): void {
    const { state } = test;
    this.arm(test, RING_TIMEOUT_MS, 'no-answer');

    const received = call.receiver.subscribe();
    received.on('data', (chunk: Buffer) => {
      // The engine plays out silence from the moment the relay link is up, before anybody answers.
      if (!state.answeredAt) return;
      test.chunks.push(chunk);
      test.bytes += chunk.length;
      test.recorder?.add('theirs', chunk);
      state.heardSeconds = Math.round((test.bytes / 2 / PCM_SAMPLE_RATE) * 10) / 10;
      state.heardPeak = Math.max(state.heardPeak, Math.round(pcmPeak(chunk) * 1000) / 1000);
    });

    call.on('error', (error: unknown) => this.fail(test, error));
    // What the library saw, by name only: a call that never connects is undiagnosable without it.
    call.on('debug', (event: { type?: string; reason?: unknown; detail?: unknown; code?: unknown }) =>
      this.trace(test, `engine ${String(event.type)}`, {
        reason: event.reason,
        detail: event.detail,
        code: event.code,
      }),
    );
    const onStatus = (status: string): void => {
      this.logger.log(`Test call ${state.id}: ${status}`, { action: 'test_call_status', sessionId: state.sessionId });
      if (this.ended(test)) return;
      if (status === 'ended') {
        const reason = call.state.endReason;
        const detail = reason && 'reason' in reason && reason.reason ? `: ${String(reason.reason)}` : '';
        this.finish(test, reason ? `${reason.by}${detail}` : 'ended');
        return;
      }
      if (status === 'active' && !state.answeredAt) {
        state.answeredAt = new Date().toISOString();
        this.arm(test, TALK_LIMIT_MS, 'time-limit');
        const player = library.createAudioPlayer();
        player.on('error', (error: unknown) => this.fail(test, error));
        call.subscribe(player);
        const recorder = new CallRecorder();
        test.recorder = recorder;
        test.outbound = new LiveAudio(frame => recorder.add('ours', frame));
        // The player only needs read/ended/readable/destroy from a resource.
        player.play(test.outbound as unknown as Parameters<typeof player.play>[0]);
        call.once('ended', () => player.stop());
      }
      state.status = status as TestCallState['status'];
    };
    call.on('stateChange', (_from: unknown, to: { status: string }) => onStatus(to.status));
    // The state may have moved between place() resolving and the listener above.
    const current: string = call.status;
    if (current !== 'offering') onStatus(current);
  }

  private arm(test: RunningTest, ms: number, reason: string): void {
    clearTimeout(test.timer);
    test.timer = setTimeout(() => void this.stop(test, reason), ms);
    test.timer.unref();
  }

  private async stop(test: RunningTest, reason: string): Promise<void> {
    if (this.ended(test)) return;
    clearTimeout(test.timer);
    if (test.call) {
      let grace: NodeJS.Timeout | undefined;
      await Promise.race([
        test.call.hangup().catch((error: unknown) => this.fail(test, error)),
        new Promise<void>(resolve => {
          grace = setTimeout(resolve, HANGUP_GRACE_MS);
        }),
      ]);
      clearTimeout(grace);
    }
    // A local hang-up reaches finish() through the state change first; the reason asked for says more.
    this.finish(test, reason);
    test.state.endReason = reason;
  }

  private mediaStats(test: RunningTest): string | undefined {
    try {
      return test.call?.mediaStats?.slice(0, 1500);
    } catch {
      return undefined;
    }
  }

  private trace(test: RunningTest, step: string, details: Record<string, unknown> = {}): void {
    this.logger.log(`Test call ${test.state.id}: ${step}`, { action: 'test_call_trace', ...details });
  }

  private fail(test: RunningTest, error: unknown): void {
    test.state.error = error instanceof Error ? error.message : String(error);
    this.logger.warn('Test call error', { action: 'test_call_error', error: test.state.error });
  }

  private finish(test: RunningTest, reason: string): void {
    if (this.ended(test)) return;
    clearTimeout(test.timer);
    test.state.status = 'ended';
    test.state.endedAt = new Date().toISOString();
    test.state.endReason = reason;
    const recorded = test.recorder?.stereo();
    if (recorded?.length) {
      test.recording = wavFile(recorded, 2);
      test.state.hasRecording = true;
    }
    test.recorder = undefined;
    test.chunks = [];
    test.release?.();
    this.trace(test, 'media at the end', { stats: this.mediaStats(test) });
    void test.manager?.destroy().catch((error: unknown) => this.fail(test, error));
    this.logger.log(`Test call ${test.state.id} ended: ${reason}`, {
      action: 'test_call_ended',
      heardSeconds: test.state.heardSeconds,
      heardPeak: test.state.heardPeak,
    });
  }
}
