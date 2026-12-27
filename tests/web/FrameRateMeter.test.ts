import { describe, expect, it } from 'vitest';

import { FrameRateMeter } from '../../apps/web/src/counters/FrameRateMeter.js';

describe('FrameRateMeter', () => {
  it('returns zero before any samples arrive', () => {
    const meter = new FrameRateMeter();
    expect(meter.getFps()).toBe(0);
    expect(meter.getNoPoseShare()).toBe(0);
  });

  it('computes fps from the timestamp span', () => {
    const meter = new FrameRateMeter(2000);
    for (let i = 0; i < 10; i += 1) {
      meter.observe(i * 100, true);
    }
    // 10 samples over 900 ms -> 9 intervals / 0.9 s = 10 fps.
    expect(meter.getFps()).toBeCloseTo(10, 0);
  });

  it('drops samples outside the window', () => {
    const meter = new FrameRateMeter(500);
    for (let i = 0; i < 20; i += 1) {
      meter.observe(i * 50, true);
    }
    // The last observation is at t=950, so samples with t < 450 are dropped.
    // The remaining samples span t=450..950 = 500 ms with 11 samples
    // (indices 9..19 inclusive) -> 10 intervals / 0.5 s = 20 fps.
    expect(meter.getFps()).toBeCloseTo(20, 0);
  });

  it('reports the share of no-pose samples in the window', () => {
    const meter = new FrameRateMeter();
    for (let i = 0; i < 10; i += 1) {
      meter.observe(i * 30, i < 3);
    }
    // 3 pose + 7 no-pose in the window.
    expect(meter.getNoPoseShare()).toBeCloseTo(0.7, 2);
  });

  it('clear resets both signals', () => {
    const meter = new FrameRateMeter();
    meter.observe(0, true);
    meter.observe(50, false);
    meter.clear();
    expect(meter.getFps()).toBe(0);
    expect(meter.getNoPoseShare()).toBe(0);
  });
});
