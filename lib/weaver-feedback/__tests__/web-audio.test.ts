/**
 * WEX-PWA-01 Track B B4 — self-check for the Web Audio feedback renderer.
 *
 * Covers the non-trivial adapter logic: no autoplay, gesture-gated init,
 * opt-out enforcement, rate limiting, bounded duration, conservative gain,
 * attack/release envelopes, and feature-detected haptics degradation.
 * Runs in node (no real AudioContext) with mocks.
 */

import { WebAudioSoundRenderer } from '../web-audio';
import { createWebFeedbackAdapter } from '../index';

const rampCalls: Array<{ method: string; value: number; time: number }> = [];
const freqCalls: Array<{ freq: number; time: number }> = [];
const startTimes: number[] = [];
const stopTimes: number[] = [];
const createdOscs: FakeOscillatorNode[] = [];
const createdGains: FakeGainNode[] = [];

class FakeGainNode {
  gain = {
    setValueAtTime: jest.fn((v: number, t: number) => { rampCalls.push({ method: 'setValueAtTime', value: v, time: t }); return {} as never; }),
    linearRampToValueAtTime: jest.fn((v: number, t: number) => { rampCalls.push({ method: 'linearRampToValueAtTime', value: v, time: t }); return {} as never; }),
    exponentialRampToValueAtTime: jest.fn((v: number, t: number) => { rampCalls.push({ method: 'exponentialRampToValueAtTime', value: v, time: t }); return {} as never; }),
  };
  connect = jest.fn();
  disconnect = jest.fn();
}

class FakeOscillatorNode {
  type = '';
  frequency = { setValueAtTime: jest.fn((f: number, t: number) => { freqCalls.push({ freq: f, time: t }); }) } as unknown as AudioParam;
  start = jest.fn((t: number) => { startTimes.push(t); });
  stop = jest.fn((t: number) => { stopTimes.push(t); });
  connect = jest.fn();
  disconnect = jest.fn();
  onended: ((_ev: Event) => void) | null = null;
  fireEnded(): void { if (this.onended) this.onended(new Event('ended')); }
}

const fakeCtx = {
  state: 'suspended',
  currentTime: 0,
  resume: jest.fn(async () => undefined),
  suspend: jest.fn(async () => undefined),
  close: jest.fn(async () => undefined),
  createGain: jest.fn(() => { const g = new FakeGainNode(); createdGains.push(g); return g; }),
  createOscillator: jest.fn(() => { const o = new FakeOscillatorNode(); createdOscs.push(o); return o; }),
  destination: {} as AudioNode,
};

(globalThis as any).AudioContext = jest.fn(() => fakeCtx);
(globalThis as any).window = { AudioContext: (globalThis as any).AudioContext };
(globalThis as any).document = {
  addEventListener: jest.fn(),
  removeEventListener: jest.fn(),
};

const baseParams = {
  oscillator: 'sine' as const,
  frequency_hz: 440,
  duration_ms: 100,
  attack_ms: 10,
  decay_ms: 10,
  gain: 1,
};

beforeEach(() => {
  jest.clearAllMocks();
  rampCalls.length = 0;
  freqCalls.length = 0;
  startTimes.length = 0;
  stopTimes.length = 0;
  createdOscs.length = 0;
  createdGains.length = 0;
});

describe('no autoplay / init gating', () => {
  test('nothing runs at import: no AudioContext created before init()', () => {
    expect((globalThis as any).AudioContext).not.toHaveBeenCalled();
  });

  test('init() creates and resumes the AudioContext once', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    expect((globalThis as any).AudioContext).toHaveBeenCalledTimes(1);
    expect(fakeCtx.resume).toHaveBeenCalled();
    expect((renderer as any).initialized).toBe(true);
    renderer.destroy();
  });

  test('play() without init() renders nothing', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.play(baseParams);
    expect(fakeCtx.createOscillator).not.toHaveBeenCalled();
  });
});

describe('sound guardrails', () => {
  test('sound opt-out is enforced: no oscillator when disabled', async () => {
    const renderer = new WebAudioSoundRenderer();
    renderer.setSoundEnabled(false);
    await renderer.init();
    await renderer.play(baseParams);
    expect(fakeCtx.createOscillator).not.toHaveBeenCalled();
    renderer.destroy();
  });

  test('rate limiting drops sounds closer than 250ms', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play(baseParams);
    await renderer.play({ ...baseParams, gain: 0.5 });
    expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(1);
    renderer.destroy();
  });

  test('amplitude is conservative: gain clamped to 0.1 max', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play({ ...baseParams, gain: 1 });
    const linear = rampCalls.find((r) => r.method === 'linearRampToValueAtTime');
    expect(linear).toBeDefined();
    expect(linear!.value).toBeGreaterThan(0);
    expect(linear!.value).toBeLessThanOrEqual(0.1);
    renderer.destroy();
  });

  test('duration is bounded at 2000ms', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play({ ...baseParams, duration_ms: 100000 });
    expect(stopTimes[0]).toBeLessThanOrEqual(2.1);
    renderer.destroy();
  });

  test('smooth attack and release envelopes', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play(baseParams);
    expect(rampCalls.some((r) => r.method === 'linearRampToValueAtTime' && r.time > 0)).toBe(true);
    expect(rampCalls.some((r) => r.method === 'exponentialRampToValueAtTime')).toBe(true);
    expect(rampCalls.some((r) => r.method === 'setValueAtTime' && r.value === 0)).toBe(true);
    renderer.destroy();
  });

  test('frequency is clamped to the safe low end', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play({ ...baseParams, frequency_hz: 20 });
    expect(freqCalls[0]!.freq).toBeGreaterThanOrEqual(60);
    renderer.destroy();
  });

  test('frequency is clamped to the safe high end', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play({ ...baseParams, frequency_hz: 20000 });
    expect(freqCalls[0]!.freq).toBeLessThanOrEqual(1200);
    renderer.destroy();
  });

  test('cleanup runs on sound end', async () => {
    const renderer = new WebAudioSoundRenderer();
    await renderer.init();
    await renderer.play(baseParams);
    expect(createdOscs.length).toBe(1);
    createdOscs[0]!.fireEnded();
    expect(createdOscs[0]!.disconnect).toHaveBeenCalled();
    expect(createdGains[0]!.disconnect).toHaveBeenCalled();
    renderer.destroy();
  });
});

describe('vibration (Web Vibration API, feature detection)', () => {
  const originalVibrate = (navigator as any).vibrate;

  afterEach(() => {
    (navigator as any).vibrate = originalVibrate;
  });

  test('vibrates only when enabled and supported', () => {
    (navigator as any).vibrate = jest.fn();
    const adapter = createWebFeedbackAdapter({ hapticsEnabled: true });
    expect(adapter.capabilities.haptics).toBe(true);
    adapter.vibrate([100, 50, 100]);
    expect((navigator as any).vibrate).toHaveBeenCalledWith([100, 50, 100]);

    adapter.setHapticsEnabled(false);
    adapter.vibrate([100]);
    expect((navigator as any).vibrate).toHaveBeenCalledTimes(1);
  });

  test('unsupported platform degrades silently (no iPhone haptic claims)', () => {
    delete (navigator as any).vibrate;
    const adapter = createWebFeedbackAdapter({ hapticsEnabled: true });
    expect(adapter.capabilities.haptics).toBe(false);
    expect(() => adapter.vibrate([100])).not.toThrow();
    expect((navigator as any).vibrate).toBeUndefined();
  });

  test('play() triggers haptics without requiring audio init', () => {
    (navigator as any).vibrate = jest.fn();
    const adapter = createWebFeedbackAdapter({ hapticsEnabled: true, soundEnabled: false });
    adapter.play({ haptics: [50] });
    expect((navigator as any).vibrate).toHaveBeenCalledWith([50]);
    expect(adapter.capabilities.audio).toBe(WebAudioSoundRenderer.isAvailable());
  });
});
