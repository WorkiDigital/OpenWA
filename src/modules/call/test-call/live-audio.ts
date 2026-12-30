import { FRAME_SAMPLES_16K, testMelody } from './pcm';

/** Frames of microphone audio kept waiting. More than this is dropped, so the delay cannot grow. */
const MAX_QUEUED = 8;
const FRAME_BYTES = FRAME_SAMPLES_16K * 2;

/**
 * What the player pulls, one 60 ms frame at a time. Plays the test melody until the browser sends
 * microphone audio; from then on plays the microphone, with silence when nothing is waiting. It never
 * runs dry: a gap in the outbound stream drops the call to "Reconnecting".
 */
export class LiveAudio {
  readonly ended = false;
  readonly readable = true;
  playbackDuration = 0;
  private queue: Int16Array[] = [];
  private pending = Buffer.alloc(0);
  private live = false;
  private position = 0;
  private readonly melody = testMelody(4);

  /** `onFrame` receives each frame as it goes into the call, for the recording. */
  constructor(private readonly onFrame?: (pcm: Buffer) => void) {}

  /** Adds s16le mono 16 kHz microphone audio. */
  push(pcm: Buffer): void {
    if (!pcm.length) return;
    this.live = true;
    this.pending = Buffer.concat([this.pending, pcm]);
    while (this.pending.length >= FRAME_BYTES) {
      this.queue.push(toSamples(this.pending.subarray(0, FRAME_BYTES)));
      this.pending = this.pending.subarray(FRAME_BYTES);
    }
    if (this.queue.length > MAX_QUEUED) this.queue.splice(0, this.queue.length - MAX_QUEUED);
  }

  read(): Int16Array {
    const frame = this.next();
    this.onFrame?.(Buffer.from(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength)));
    return frame;
  }

  private next(): Int16Array {
    this.playbackDuration += 60;
    if (this.live) return this.queue.shift() ?? new Int16Array(FRAME_SAMPLES_16K);
    const at = this.position;
    this.position = (at + FRAME_BYTES) % (this.melody.length - (this.melody.length % FRAME_BYTES));
    return toSamples(this.melody.subarray(at, at + FRAME_BYTES));
  }

  destroy(): void {
    this.queue = [];
  }
}

function toSamples(bytes: Buffer): Int16Array {
  const out = new Int16Array(FRAME_SAMPLES_16K);
  for (let i = 0; i < out.length; i++) out[i] = bytes.readInt16LE(i * 2);
  return out;
}
