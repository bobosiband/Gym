import { describe, expect, it } from 'vitest';

import { PhoneMotionGuard } from '../../packages/exercise-pushup/src/strategies/PhoneMotionGuard.js';
import type { ArmingAnchor } from '../../packages/exercise-pushup/src/strategies/PushupArmingGate.js';
import { pushupFrame } from '../pushup-counter/support/Frames.js';

function anchorFrom(shoulderY: number): ArmingAnchor {
  // Mirror the geometry used by pushupFrame: shoulders at
  // (0.35, shoulderY) and (0.65, shoulderY); wrists sit below the
  // shoulders at the configured angle.
  const wristY = shoulderY + 0.1 + 0.0985; // angle 170 cos term
  return {
    leftShoulder: { x: 0.35, y: shoulderY },
    rightShoulder: { x: 0.65, y: shoulderY },
    leftWrist: { x: 0.35 + 0.0174, y: wristY },
    rightWrist: { x: 0.65 - 0.0174, y: wristY },
    shoulderWidth: 0.3,
  };
}

/**
 * The phone-motion guard catches coherent translation of the whole
 * body (shoulders + wrists shift by the same vector) and shoulder
 * zooms. These tests check that real-rep motion (shoulders drop while
 * wrists stay planted) never triggers and a clear phone shift does.
 */
describe('PhoneMotionGuard', () => {
  it('does not flag motion on a steady plank frame', () => {
    const guard = new PhoneMotionGuard();
    const anchor = anchorFrom(0.4);
    const frame = pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 });
    const result = guard.observe(frame, anchor);
    expect(result.motionDetected).toBe(false);
  });

  it('does not flag a real rep: shoulders drop, wrists stay planted', () => {
    const guard = new PhoneMotionGuard();
    const anchor: ArmingAnchor = {
      leftShoulder: { x: 0.35, y: 0.4 },
      rightShoulder: { x: 0.65, y: 0.4 },
      leftWrist: { x: 0.367, y: 0.598 },
      rightWrist: { x: 0.633, y: 0.598 },
      shoulderWidth: 0.3,
    };
    // Build a down-phase frame but override the wrists back to the
    // anchor position (realistic plank mechanics: wrists stay on the
    // floor while the shoulders descend).
    const down = pushupFrame({ leftElbowDeg: 90, rightElbowDeg: 90, shoulderY: 0.55, hipY: 0.5 });
    const plantedWrists = down.map((lm, i) => {
      if (i === 15) {
        return { ...lm, x: 0.367, y: 0.598 };
      }
      if (i === 16) {
        return { ...lm, x: 0.633, y: 0.598 };
      }
      return lm;
    });
    const result = guard.observe(plantedWrists, anchor);
    expect(result.motionDetected).toBe(false);
  });

  it('flags coherent translation: shoulders and wrists both shifted by the same vector', () => {
    const guard = new PhoneMotionGuard();
    const anchor = anchorFrom(0.4);
    // Build a frame then shift every landmark by (+0.15, +0.05) to
    // simulate the camera panning.
    const frame = pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 });
    const shifted = frame.map((lm) => ({ ...lm, x: lm.x + 0.15, y: lm.y + 0.05 }));
    const result = guard.observe(shifted, anchor);
    expect(result.motionDetected).toBe(true);
    expect(result.reason).toBe('keep the phone still');
  });

  it('returns no motion when wrists are not visible (missing signal is not motion)', () => {
    const guard = new PhoneMotionGuard();
    const anchor = anchorFrom(0.4);
    const frame = pushupFrame({
      leftElbowDeg: 170,
      rightElbowDeg: 170,
      shoulderY: 0.4,
      hipY: 0.5,
      leftArmVisibility: 0.1,
      rightArmVisibility: 0.1,
    });
    const shifted = frame.map((lm) => ({ ...lm, x: lm.x + 0.3, y: lm.y + 0.3 }));
    const result = guard.observe(shifted, anchor);
    expect(result.motionDetected).toBe(false);
  });
});
