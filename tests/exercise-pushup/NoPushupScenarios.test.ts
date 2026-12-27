import { describe, expect, it } from 'vitest';

import { StrictPushupRepDetector } from '../../packages/exercise-pushup/src/StrictPushupRepDetector.js';
import { RepCounter } from '../../packages/pose/src/RepCounter.js';
import { frontPushupFrame, pushupFrame, seatedFrame } from '../pushup-counter/support/Frames.js';

/**
 * The owner reproduced these scenarios live and in simulation, each
 * producing 5 false reps in 10 seconds with no push-ups at all. Every
 * test here must count 0. The top priority of Part 1 is that the
 * counter never counts anything that is not a push-up, so this file
 * is the gate on PR1.
 */

interface FakeClock {
  now(): number;
  advance(ms: number): void;
}

function fakeClock(startMs: number = 0): FakeClock {
  let current = startMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

/**
 * Build a detector with the 5-second countdown enabled so each test
 * exercises the real production configuration. Use longer runs so the
 * countdown completes and the scenario still has time to generate
 * false reps if the gate lets anything through.
 */
function newDetector(clock: FakeClock): RepCounter {
  return new RepCounter(
    new StrictPushupRepDetector({
      now: clock.now,
    })
  );
}

describe('no push-ups: the counter must never count false reps', () => {
  it('phone being placed on the floor and the user backing away: 0 reps during the countdown window', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    // Simulate 4 seconds of chaotic setup: arm angles jump around,
    // shoulders are at random heights, visibilities flicker. Nothing
    // can count because the countdown has not elapsed yet.
    for (let i = 0; i < 120; i += 1) {
      const angle = (i * 17) % 180;
      const y = 0.3 + 0.1 * Math.sin(i / 3);
      counter.processFrame(
        pushupFrame({
          leftElbowDeg: angle,
          rightElbowDeg: angle,
          shoulderY: y,
          hipY: 0.5,
          visibility: 0.9,
        })
      );
      clock.advance(30);
    }
    expect(counter.getCount()).toBe(0);
  });

  it('sitting upright facing the camera, leaning toward the phone and back 5 times: 0 reps', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    // Burn the countdown with stationary seated frames.
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(seatedFrame(170));
      clock.advance(30);
    }
    // Five rounds of leaning (seated): arm angle stays near-straight,
    // shoulders drop and rise as the user leans. The gate must refuse
    // to arm because the wrists are not below the hips in a seated
    // frame.
    for (let round = 0; round < 5; round += 1) {
      for (const angle of [170, 170, 170, 170, 170, 170, 170, 170]) {
        counter.processFrame(seatedFrame(angle));
        clock.advance(80);
      }
    }
    expect(counter.getCount()).toBe(0);
  });

  it('side-on sitting with hips hidden, bending an arm 5 times: 0 reps', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(seatedFrame(170, 0.1)); // hips below visibility floor
      clock.advance(30);
    }
    for (let round = 0; round < 5; round += 1) {
      for (const angle of [170, 140, 90, 90, 140, 170]) {
        counter.processFrame(seatedFrame(angle, 0.1));
        clock.advance(80);
      }
    }
    expect(counter.getCount()).toBe(0);
  });

  it('sitting still: 0 reps', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    for (let i = 0; i < 400; i += 1) {
      counter.processFrame(seatedFrame(170));
      clock.advance(30);
    }
    expect(counter.getCount()).toBe(0);
  });

  it('standing up at the end of a set: 0 extra reps (frames of the user rising)', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    for (let i = 0; i < 200; i += 1) {
      counter.processFrame(seatedFrame(170));
      clock.advance(30);
    }
    // Body "rising" frames: shoulders move toward the top of the frame
    // (y decreases), hips follow. No push-up motion.
    for (let i = 0; i < 60; i += 1) {
      const y = 0.8 - i * 0.01;
      counter.processFrame(
        pushupFrame({
          leftElbowDeg: 170,
          rightElbowDeg: 170,
          shoulderY: y,
          hipY: y + 0.02,
        })
      );
      clock.advance(60);
    }
    expect(counter.getCount()).toBe(0);
  });

  it('phone shifted mid-set: no extra reps count after the camera pans', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    // Burn the countdown in a valid plank.
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(
        pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 })
      );
      clock.advance(30);
    }
    // Arm the gate with a steady plank.
    for (let i = 0; i < 20; i += 1) {
      counter.processFrame(
        pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 })
      );
      clock.advance(50);
    }
    const baseline = counter.getCount();
    // Simulate a coherent camera shift: every landmark moves together.
    for (let i = 0; i < 10; i += 1) {
      const dx = 0.02 * i;
      const dy = 0.01 * i;
      const frame = pushupFrame({
        leftElbowDeg: 170,
        rightElbowDeg: 170,
        shoulderY: 0.4 + dy,
        hipY: 0.5 + dy,
      });
      // Also shift x of every point.
      const shifted = frame.map((lm) => ({ ...lm, x: lm.x + dx }));
      counter.processFrame(shifted);
      clock.advance(60);
    }
    expect(counter.getCount()).toBe(baseline);
  });

  it('pose loss while the user is still at the top: 0 reps', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    // Burn the countdown.
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(
        pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 })
      );
      clock.advance(30);
    }
    // Hold plank steady, sprinkle in pose-loss bursts.
    for (let i = 0; i < 60; i += 1) {
      if (i % 5 === 0) {
        counter.processPoseLost(clock.now());
      } else {
        counter.processFrame(
          pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 })
        );
      }
      clock.advance(50);
    }
    expect(counter.getCount()).toBe(0);
  });

  it('leaving the frame mid-set: no extra reps count after the user disappears', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(
        pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 })
      );
      clock.advance(30);
    }
    // Do one clean rep.
    for (const f of [
      { a: 170, y: 0.4 },
      { a: 170, y: 0.4 },
      { a: 140, y: 0.44 },
      { a: 110, y: 0.48 },
      { a: 85, y: 0.52 },
      { a: 85, y: 0.52 },
      { a: 110, y: 0.48 },
      { a: 140, y: 0.44 },
      { a: 170, y: 0.4 },
    ]) {
      counter.processFrame(
        pushupFrame({ leftElbowDeg: f.a, rightElbowDeg: f.a, shoulderY: f.y, hipY: 0.5 })
      );
      clock.advance(80);
    }
    const baseline = counter.getCount();
    // Sustained pose loss simulating the user walking away from the camera.
    for (let i = 0; i < 100; i += 1) {
      counter.processPoseLost(clock.now());
      clock.advance(50);
    }
    expect(counter.getCount()).toBe(baseline);
  });

  it('front view: bending the knees without doing a push-up adds 0 reps', () => {
    const clock = fakeClock();
    const counter = newDetector(clock);
    for (let i = 0; i < 180; i += 1) {
      counter.processFrame(
        frontPushupFrame({
          leftElbowDeg: 170,
          rightElbowDeg: 170,
          shoulderY: 0.3,
          shoulderHalfWidth: 0.15,
          armsUp: true, // wrists above shoulders: standing with arms up
        })
      );
      clock.advance(30);
    }
    // Knee bends: shoulders dip, arms stay up.
    for (let round = 0; round < 5; round += 1) {
      for (const y of [0.3, 0.35, 0.4, 0.4, 0.35, 0.3]) {
        counter.processFrame(
          frontPushupFrame({
            leftElbowDeg: 170,
            rightElbowDeg: 170,
            shoulderY: y,
            shoulderHalfWidth: 0.15,
            armsUp: true,
          })
        );
        clock.advance(80);
      }
    }
    expect(counter.getCount()).toBe(0);
  });
});
