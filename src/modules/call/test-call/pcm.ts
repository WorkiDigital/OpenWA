/** The call engine's audio format: signed 16-bit little-endian, mono, 16 kHz. */
export const PCM_SAMPLE_RATE = 16_000;
/** Samples in one 60 ms engine frame. */
export const FRAME_SAMPLES_16K = 960;

/** Notes of the test melody in Hz; 0 is a rest. One phrase takes 2 s, then 2 s of silence to talk in. */
const MELODY = [523, 659, 784, 1047, 0, 0, 0, 0];
const NOTE_SECONDS = 0.5;

/**
 * A short melody repeated with pauses. The pauses are real silent samples: the peer's phone drops the
 * call to "Reconnecting" when the outbound audio has gaps, so the stream must never stop during a call.
 */
export function testMelody(seconds: number): Buffer {
  const total = Math.floor(seconds * PCM_SAMPLE_RATE);
  const noteSamples = Math.floor(NOTE_SECONDS * PCM_SAMPLE_RATE);
  const fade = Math.floor(0.02 * PCM_SAMPLE_RATE);
  const out = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    const frequency = MELODY[Math.floor(i / noteSamples) % MELODY.length];
    if (!frequency) continue;
    const at = i % noteSamples;
    const envelope = Math.min(1, at / fade, (noteSamples - at) / fade);
    out.writeInt16LE(Math.round(Math.sin((2 * Math.PI * frequency * at) / PCM_SAMPLE_RATE) * envelope * 9000), i * 2);
  }
  return out;
}

/** The loudest sample, 0..1. */
export function pcmPeak(pcm: Buffer): number {
  let peak = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  return peak / 32768;
}

/** Wraps 16 kHz PCM in a WAV header. With two channels the samples are interleaved. */
export function wavFile(pcm: Buffer, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(PCM_SAMPLE_RATE, 24);
  header.writeUInt32LE(PCM_SAMPLE_RATE * 2 * channels, 28);
  header.writeUInt16LE(2 * channels, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
