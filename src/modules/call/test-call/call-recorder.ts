import { PCM_SAMPLE_RATE } from './pcm';

const BYTES_PER_MS = (PCM_SAMPLE_RATE * 2) / 1000;
/** A side this far behind the clock had a gap, filled with silence. Less than this is ordinary jitter. */
const MAX_LAG_MS = 500;

export type CallSide = 'ours' | 'theirs';

/**
 * Keeps both sides of an answered call and mixes them into stereo: ours on the left, theirs on the right.
 * Each side is a continuous stream counted from the answer, so the clock only matters when one of them stops.
 */
export class CallRecorder {
  private readonly tracks: Record<CallSide, { parts: Buffer[]; bytes: number }> = {
    ours: { parts: [], bytes: 0 },
    theirs: { parts: [], bytes: 0 },
  };
  private readonly startedAt = Date.now();

  /** Adds s16le mono 16 kHz audio that has just been sent or received. */
  add(side: CallSide, pcm: Buffer): void {
    const track = this.tracks[side];
    const expected = Math.floor((Date.now() - this.startedAt) * BYTES_PER_MS) - pcm.length;
    let gap = expected - track.bytes;
    if (gap > MAX_LAG_MS * BYTES_PER_MS) {
      gap -= gap % 2;
      track.parts.push(Buffer.alloc(gap));
      track.bytes += gap;
    }
    track.parts.push(pcm);
    track.bytes += pcm.length;
  }

  /** Interleaved stereo PCM, as long as the longer side. Empty when nothing was added. */
  stereo(): Buffer {
    const left = Buffer.concat(this.tracks.ours.parts);
    const right = Buffer.concat(this.tracks.theirs.parts);
    const samples = Math.floor(Math.max(left.length, right.length) / 2);
    const out = Buffer.alloc(samples * 4);
    for (let i = 0; i < samples; i++) {
      if (i * 2 + 1 < left.length) out.writeInt16LE(left.readInt16LE(i * 2), i * 4);
      if (i * 2 + 1 < right.length) out.writeInt16LE(right.readInt16LE(i * 2), i * 4 + 2);
    }
    return out;
  }
}
