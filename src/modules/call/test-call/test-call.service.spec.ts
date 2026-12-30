import { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import { PassThrough } from 'node:stream';
import { EngineRegistry } from '../../../engine/engine-registry.service';
import { RING_TIMEOUT_MS, TALK_LIMIT_MS, TestCallService } from './test-call.service';
import { pcmPeak, testMelody, wavFile } from './pcm';
import { CallRecorder } from './call-recorder';

class FakeCall extends EventEmitter {
  state: { status: string; endReason?: { by: string; reason?: string } } = { status: 'offering' };
  readonly audio = new PassThrough();
  readonly receiver = { subscribe: (): Readable => this.audio };
  readonly subscribe = jest.fn();
  readonly hangup = jest.fn(() => {
    this.move('ended', { by: 'local' });
    return Promise.resolve();
  });
  get status(): string {
    return this.state.status;
  }
  move(status: string, endReason?: { by: string; reason?: string }): void {
    const from = this.state;
    this.state = { status, endReason };
    this.emit('stateChange', from, this.state);
    this.emit(status, from, this.state);
  }
}

function setup(numberId: string | null = '558587814203@c.us') {
  const call = new FakeCall();
  const manager = Object.assign(new EventEmitter(), {
    place: jest.fn().mockResolvedValue(call),
    destroy: jest.fn().mockResolvedValue(undefined),
  });
  const player = Object.assign(new EventEmitter(), { play: jest.fn(), stop: jest.fn() });
  const engine = {
    getNumberId: jest.fn().mockResolvedValue(numberId),
    voiceCallSocket: jest.fn(() => ({ ev: new EventEmitter() })),
  };
  const engines = new EngineRegistry();
  engines.set('s1', engine as never);
  const service = new TestCallService(engines);
  jest.spyOn(service as never, 'loadLibrary').mockResolvedValue({
    createCallManager: jest.fn(() => manager),
    createAudioPlayer: jest.fn(() => player),
  } as never);
  return { service, call, manager, player, engine, engines };
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

describe('TestCallService', () => {
  beforeEach(() => {
    process.env.CALLS_TEST_ENABLED = 'true';
  });
  afterEach(() => {
    delete process.env.CALLS_TEST_ENABLED;
    jest.useRealTimers();
  });

  it('refuses to call while turned off', async () => {
    delete process.env.CALLS_TEST_ENABLED;
    const { service, manager } = setup();
    await expect(service.start('s1', '5585987814203')).rejects.toMatchObject({ status: 404 });
    expect(manager.place).not.toHaveBeenCalled();
  });

  it('calls the id WhatsApp reports, plays the melody once answered and keeps what the peer said', async () => {
    const { service, call, manager, player } = setup();
    await service.start('s1', '5585987814203');
    expect(manager.place).toHaveBeenCalledWith('558587814203@s.whatsapp.net');
    call.audio.write(testMelody(1));
    await tick();
    expect(service.status('s1')?.heardSeconds).toBe(0);
    call.move('ringing');
    expect(service.status('s1')?.status).toBe('ringing');
    expect(player.play).not.toHaveBeenCalled();
    call.move('active');
    expect(player.play).toHaveBeenCalledTimes(1);

    call.audio.write(testMelody(1));
    await tick();
    expect(service.status('s1')).toMatchObject({ status: 'active', heardSeconds: 1 });
    expect(service.status('s1')!.heardPeak).toBeGreaterThan(0.2);

    call.move('ended', { by: 'peer', reason: 'terminate' });
    expect(service.status('s1')).toMatchObject({ status: 'ended', endReason: 'peer: terminate', hasRecording: true });
    // Stereo: the second heard on the right, our side (nothing pulled by the fake player) silent on the left.
    expect(service.recording('s1').length).toBe(44 + 64_000);
    expect(manager.destroy).toHaveBeenCalledTimes(1);
  });

  it('sends the microphone into the call and returns what the other side said', async () => {
    const { service, call, player } = setup();
    await service.start('s1', '5585987814203');
    call.move('active');
    const outbound = (player.play.mock.calls[0] as [{ read(): Int16Array }])[0];
    // Until the browser sends audio, the melody plays.
    expect(outbound.read().some(sample => sample !== 0)).toBe(true);
    service.audio('s1', Buffer.alloc(1920, 1), 0);
    expect(outbound.read()[0]).toBe(257);
    expect(outbound.read()[0]).toBe(0);
    call.audio.write(Buffer.alloc(3200, 2));
    await tick();
    const first = service.audio('s1', Buffer.alloc(0), 0);
    expect(first).toMatchObject({ cursor: 3200 });
    expect(first.audio.length).toBe(3200);
    expect(service.audio('s1', Buffer.alloc(0), first.cursor).audio.length).toBe(0);
  });

  it('records our voice on the left and theirs on the right', async () => {
    const { service, call, player } = setup();
    await service.start('s1', '5585987814203');
    call.move('active');
    const outbound = (player.play.mock.calls[0] as [{ read(): Int16Array }])[0];
    service.audio('s1', Buffer.alloc(1920, 1), 0);
    outbound.read();
    call.audio.write(Buffer.alloc(1920, 2));
    await tick();
    await service.hangup('s1');
    const wav = service.recording('s1');
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.length).toBe(44 + 3840);
    expect(wav.readInt16LE(44)).toBe(257);
    expect(wav.readInt16LE(46)).toBe(514);
  });

  it('fills the gap of a side that stopped, so both stay in step', () => {
    jest.useFakeTimers();
    const recorder = new CallRecorder();
    recorder.add('ours', Buffer.alloc(1920, 1));
    jest.advanceTimersByTime(2_000);
    recorder.add('ours', Buffer.alloc(1920, 1));
    // Two seconds of stereo: the second frame ends where the clock is.
    expect(recorder.stereo().length).toBe(128_000);
  });

  it('answers 400 for a number that is not on WhatsApp', async () => {
    const { service, manager } = setup(null);
    await expect(service.start('s1', '5585987814203')).rejects.toMatchObject({ status: 400 });
    expect(manager.place).not.toHaveBeenCalled();
    expect(service.status('s1')).toBeNull();
  });

  it('answers 400 for an engine that cannot call', async () => {
    const { service, engines } = setup();
    engines.set('s2', { getNumberId: jest.fn() } as never);
    await expect(service.start('s2', '5585987814203')).rejects.toMatchObject({ status: 400 });
  });

  it('runs one test at a time', async () => {
    const { service } = setup();
    await service.start('s1', '5585987814203');
    await expect(service.start('s1', '5585987814203')).rejects.toMatchObject({ status: 409 });
  });

  it('hangs up when nobody answers, and at the talk limit', async () => {
    jest.useFakeTimers();
    const first = setup();
    await first.service.start('s1', '5585987814203');
    await jest.advanceTimersByTimeAsync(RING_TIMEOUT_MS);
    expect(first.call.hangup).toHaveBeenCalledTimes(1);
    expect(first.service.status('s1')).toMatchObject({ status: 'ended', endReason: 'no-answer' });

    const second = setup();
    await second.service.start('s1', '5585987814203');
    second.call.move('active');
    await jest.advanceTimersByTimeAsync(TALK_LIMIT_MS);
    expect(second.service.status('s1')).toMatchObject({ status: 'ended', endReason: 'time-limit' });
  });

  it('reports a failed offer as the result of the test and frees the next one', async () => {
    const { service, manager, call } = setup();
    manager.place.mockRejectedValueOnce(new Error('No callable devices for the peer'));
    await expect(service.start('s1', '5585987814203')).resolves.toMatchObject({
      status: 'ended',
      error: 'No callable devices for the peer',
    });
    expect(manager.destroy).toHaveBeenCalled();
    manager.place.mockResolvedValue(call);
    await expect(service.start('s1', '5585987814203')).resolves.toMatchObject({ status: 'offering' });
  });
});

describe('pcm', () => {
  it('makes a melody with real silence in it and a readable WAV', () => {
    const pcm = testMelody(4);
    expect(pcm.length).toBe(4 * 32_000);
    expect(pcmPeak(pcm.subarray(0, 32_000))).toBeGreaterThan(0.2);
    expect(pcmPeak(pcm.subarray(2 * 32_000))).toBe(0);
    const wav = wavFile(pcm);
    expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
  });
});
