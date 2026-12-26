import { testCallApi } from '../services/api';

const RATE = 16_000;
const SEND_EVERY_MS = 180;

type SinkContext = AudioContext & { setSinkId?: (deviceId: string) => Promise<void> };

/** Chrome and Edge can choose the speaker; Safari and Firefox use the system one. */
export const canChooseOutput = typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

function toBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function fromBase64(data: string): Int16Array {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
}

/** The microphone and speaker of one test call. */
export class LiveCallAudio {
  muted = false;
  private readonly context = new AudioContext({ sampleRate: RATE }) as SinkContext;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private processor?: ScriptProcessorNode;
  private queued: Int16Array[] = [];
  private cursor = 0;
  private playAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private tone?: OscillatorNode;

  /** Opens (or changes) the microphone. Asks the browser for permission the first time. */
  async useMicrophone(deviceId: string): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true },
    });
    this.stream?.getTracks().forEach(track => track.stop());
    this.source?.disconnect();
    this.stream = stream;
    if (!this.processor) {
      // ScriptProcessor is old but needs no worklet file, which the page's security policy would block.
      this.processor = this.context.createScriptProcessor(1024, 1, 1);
      this.processor.onaudioprocess = event => {
        const input = event.inputBuffer.getChannelData(0);
        const samples = new Int16Array(input.length);
        if (!this.muted)
          for (let i = 0; i < input.length; i++) samples[i] = Math.max(-1, Math.min(1, input[i])) * 32767;
        this.queued.push(samples);
        if (this.queued.length > 20) this.queued.shift();
      };
      this.processor.connect(this.context.destination);
    }
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.processor);
    await this.context.resume();
  }

  async useSpeaker(deviceId: string): Promise<void> {
    await this.context.setSinkId?.(deviceId);
  }

  /** The "calling" tone while the other phone rings: 425 Hz, 1 s on and 4 s off, as on Brazilian lines. */
  ringing(on: boolean): void {
    if (!on) {
      this.tone?.stop();
      this.tone = undefined;
      return;
    }
    if (this.tone) return;
    const gain = this.context.createGain();
    gain.gain.value = 0;
    const now = this.context.currentTime;
    // Scheduled past the 60 s ring limit.
    for (let at = 0; at < 70; at += 5) {
      gain.gain.setValueAtTime(0.12, now + at);
      gain.gain.setValueAtTime(0, now + at + 1);
    }
    gain.connect(this.context.destination);
    this.tone = this.context.createOscillator();
    this.tone.frequency.value = 425;
    this.tone.connect(gain);
    this.tone.start();
  }

  /** Starts exchanging audio with the server while the call is up. */
  start(sessionId: string): void {
    if (this.timer) return;
    this.queued = [];
    this.timer = setInterval(() => void this.exchange(sessionId), SEND_EVERY_MS);
  }

  close(): void {
    this.ringing(false);
    clearInterval(this.timer);
    this.timer = undefined;
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach(track => track.stop());
    void this.context.close().catch(() => undefined);
  }

  private async exchange(sessionId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const parts = this.queued.splice(0);
      const mic = new Int16Array(parts.reduce((total, part) => total + part.length, 0));
      parts.reduce((at, part) => (mic.set(part, at), at + part.length), 0);
      const answer = await testCallApi.audio(sessionId, toBase64(mic), this.cursor);
      this.cursor = answer.cursor;
      this.play(fromBase64(answer.audio));
    } catch {
      // One lost round is a short gap; the next one carries on.
    } finally {
      this.busy = false;
    }
  }

  private play(samples: Int16Array): void {
    if (!samples.length || !this.timer) return;
    const buffer = this.context.createBuffer(1, samples.length, RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    const node = this.context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.context.destination);
    const now = this.context.currentTime;
    // A small cushion after a gap, and a reset if playback drifted too far behind.
    if (this.playAt < now || this.playAt > now + 1) this.playAt = now + 0.12;
    node.start(this.playAt);
    this.playAt += buffer.duration;
  }
}
