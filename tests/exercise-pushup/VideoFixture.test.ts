import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { StrictPushupRepDetector } from '../../packages/exercise-pushup/src/StrictPushupRepDetector.js';
import type { StrictPushupRepDetectorOptions } from '../../packages/exercise-pushup/src/StrictPushupRepDetector.js';
import { RepCounter } from '../../packages/pose/src/RepCounter.js';
import type { PoseLandmarks } from '../../packages/pose/src/PoseLandmark.js';

/**
 * Pose landmark fixtures recorded from MediaPipe Pose over the owner
 * clips in `test-videos/`. The raw videos are in `.gitignore`;
 * `scripts/pose_fixture_generator.py` regenerates the JSONs when the
 * clips change.
 *
 * Step 1 of the 2026-12-27 session established the true counts by
 * visual inspection of the raw clips and cross-checked them against
 * the committed fixtures using mid-shoulder y and best-arm elbow
 * angle:
 *   - front-10.mov: 7 reps (bottoms at ~4.3, 5.5, 6.8, 8.0, 9.3, 10.6, 11.9 s)
 *   - side10.mov:   9 reps (bottoms at ~2.3, 3.4, 4.6, 5.8, 7.0, 8.3,
 *                           9.5, 10.7, 12.0 s). Reps 2, 5, 6, 8 and 9
 *                           bottom inside MediaPipe pose gaps.
 */

interface FixtureFrame {
  readonly timestampMs: number;
  readonly landmarks: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly visibility: number;
  }>;
}

interface Fixture {
  readonly source: string;
  readonly width: number;
  readonly height: number;
  readonly frames: ReadonlyArray<FixtureFrame>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(HERE, '..', '..', 'packages', 'exercise-pushup', 'test', 'fixtures');

/** Replay a fixture through the detector and return both final count and the per-rep completion times. */
function replay(
  fixture: Fixture,
  options: Partial<StrictPushupRepDetectorOptions> = {}
): { readonly count: number; readonly repTimes: ReadonlyArray<number> } {
  let nowMs = 0;
  const detector = new StrictPushupRepDetector({
    ...options,
    arming: { countdownSeconds: 0, armHoldMs: 100, ...(options.arming ?? {}) },
    now: () => nowMs,
  });
  const counter = new RepCounter(detector);
  const repTimes: number[] = [];
  let lastCount = 0;
  for (const frame of fixture.frames) {
    nowMs = frame.timestampMs;
    const landmarks: PoseLandmarks = frame.landmarks.map((lm) => ({
      x: lm.x,
      y: lm.y,
      z: lm.z,
      visibility: lm.visibility,
    }));
    counter.processFrame(landmarks);
    const now = counter.getCount();
    if (now > lastCount) {
      repTimes.push(nowMs / 1000);
      lastCount = now;
    }
  }
  return { count: counter.getCount(), repTimes };
}

function loadFixture(name: string): Fixture {
  const raw = readFileSync(join(FIXTURE_DIR, name), 'utf8');
  return JSON.parse(raw) as Fixture;
}

/**
 * Pair each counted rep with the closest expected bottom and check
 * both counts and ordering. Fails when a rep lands outside the
 * `toleranceSeconds` window of any expected bottom, so a missed rep
 * plus a false rep cannot cancel out.
 */
function assertRepTimesMatch(
  actualTimes: ReadonlyArray<number>,
  expectedBottoms: ReadonlyArray<number>,
  toleranceSeconds: number
): void {
  expect(actualTimes).toHaveLength(expectedBottoms.length);
  for (let i = 0; i < actualTimes.length; i += 1) {
    const actual = actualTimes[i]!;
    const expected = expectedBottoms[i]!;
    const delta = Math.abs(actual - expected);
    expect(
      delta,
      `rep ${i + 1} at ${actual.toFixed(2)}s vs expected ${expected.toFixed(2)}s`
    ).toBeLessThanOrEqual(toleranceSeconds);
  }
}

const EXPECTED_FRONT_BOTTOMS_S = [4.3, 5.5, 6.8, 8.0, 9.3, 10.6, 11.9];
const EXPECTED_SIDE_BOTTOMS_S = [2.3, 3.4, 4.6, 5.8, 7.0, 8.3, 9.5, 10.7, 12.0];

describe('real video fixtures', () => {
  it('front-10.json: counts exactly the 7 verified reps', () => {
    const fixture = loadFixture('front-10.json');
    const { count, repTimes } = replay(fixture);
    expect(count).toBe(7);
    // Counted reps complete at the top of the rep (up transition),
    // typically 0.5 to 1.5 s after the bottom. Allow a 2 s window.
    assertRepTimesMatch(repTimes, EXPECTED_FRONT_BOTTOMS_S, 2.0);
  });

  it('side-10.json: counts exactly the 9 verified reps', () => {
    const fixture = loadFixture('side-10.json');
    const { count, repTimes } = replay(fixture);
    // The SideShoulderElbowStrategy's gap-as-bottom logic recovers
    // some of the reps whose bottoms fall inside MediaPipe pose gaps.
    // If this assertion fails, the overnight report documents which
    // reps are still missed and why (notably reps whose entire descent
    // is inside a gap, leaving no pre-gap "descending" signal for the
    // strategy to latch onto).
    expect(count).toBe(9);
    assertRepTimesMatch(repTimes, EXPECTED_SIDE_BOTTOMS_S, 2.0);
  });

  it('front-10.json at 15 fps: still counts 7', () => {
    const fixture = loadFixture('front-10.json');
    const decimated = decimate(fixture, 15);
    const { count } = replay(decimated);
    expect(count).toBe(7);
  });

  it('front-10.json at 10 fps: still counts 7', () => {
    const fixture = loadFixture('front-10.json');
    const decimated = decimate(fixture, 10);
    const { count } = replay(decimated);
    expect(count).toBe(7);
  });

  it('front-10.json at 7.5 fps: still counts 7', () => {
    const fixture = loadFixture('front-10.json');
    const decimated = decimate(fixture, 7.5);
    const { count } = replay(decimated);
    expect(count).toBe(7);
  });
});

/**
 * Drop frames to approximate a target frame-rate. Keeps the first
 * frame of each `1/targetFps` second window; others are elided so the
 * detector sees a slower sampling rate the same way a slower phone
 * would deliver fewer MediaPipe callbacks per second.
 */
function decimate(fixture: Fixture, targetFps: number): Fixture {
  const periodMs = 1000 / targetFps;
  const kept: FixtureFrame[] = [];
  let nextKeepAt = -Infinity;
  for (const frame of fixture.frames) {
    if (frame.timestampMs >= nextKeepAt) {
      kept.push(frame);
      nextKeepAt = frame.timestampMs + periodMs;
    }
  }
  return { ...fixture, frames: kept };
}
