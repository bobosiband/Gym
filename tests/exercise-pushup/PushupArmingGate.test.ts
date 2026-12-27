import { describe, expect, it } from 'vitest';

import { PushupArmingGate } from '../../packages/exercise-pushup/src/strategies/PushupArmingGate.js';
import { frontPushupFrame, pushupFrame, seatedFrame } from '../pushup-counter/support/Frames.js';

/**
 * The arming gate is the first line of defense against false reps.
 * These tests pin its behaviour against the scenarios the owner
 * reproduced live: countdown, in-position hold, sitting leans, hips
 * hidden, pose loss.
 */
describe('PushupArmingGate', () => {
  it('starts in the countdown state and stays there for the countdown window', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 5, armHoldMs: 100 });
    const frame = pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 });
    const result = gate.observe(frame, 0);
    expect(result.state).toBe('countdown');
    expect(result.armed).toBe(false);
    const later = gate.observe(frame, 2000);
    expect(later.state).toBe('countdown');
  });

  it('arms once the user holds a valid plank position still for the hold window', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 1000 });
    const frame = pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 });
    gate.observe(frame, 0);
    expect(gate.getState()).toBe('holding');
    gate.observe(frame, 500);
    expect(gate.getState()).toBe('holding');
    gate.observe(frame, 1100);
    expect(gate.getState()).toBe('armed');
    expect(gate.getAnchor()).not.toBeNull();
  });

  it('rejects a sitting pose with arms out: wrists are not below the hips', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 0 });
    const frame = seatedFrame(170);
    const result = gate.observe(frame, 0);
    expect(result.state).toBe('waitingForPosition');
    expect(result.armed).toBe(false);
  });

  it('rejects a front-view "wave" where the arms are raised above the shoulders', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 0 });
    const frame = frontPushupFrame({
      leftElbowDeg: 170,
      rightElbowDeg: 170,
      shoulderY: 0.3,
      shoulderHalfWidth: 0.15,
      armsUp: true,
    });
    const result = gate.observe(frame, 0);
    expect(result.armed).toBe(false);
  });

  it('refuses to arm while the user is still shifting into position', () => {
    const gate = new PushupArmingGate({
      countdownSeconds: 0,
      armHoldMs: 500,
      stillnessThreshold: 0.03,
    });
    for (let i = 0; i < 20; i += 1) {
      const y = 0.4 + 0.08 * Math.sin(i);
      gate.observe(
        pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: y, hipY: 0.5 }),
        i * 100
      );
    }
    expect(gate.getState()).not.toBe('armed');
  });

  it('stays armed through a down-phase frame (bent arms): the gate must not disarm mid-rep', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 0 });
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      0
    );
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      100
    );
    expect(gate.getState()).toBe('armed');
    const bent = gate.observe(
      pushupFrame({ leftElbowDeg: 90, rightElbowDeg: 90, shoulderY: 0.52, hipY: 0.5 }),
      200
    );
    expect(bent.armed).toBe(true);
  });

  it('disarms when the user stands up (shoulders rise above wrists)', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 0 });
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      0
    );
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      100
    );
    expect(gate.getState()).toBe('armed');
    // Standing up: wrists end up above shoulders (hands at head level / arms raised).
    gate.observe(
      frontPushupFrame({
        leftElbowDeg: 170,
        rightElbowDeg: 170,
        shoulderY: 0.5,
        shoulderHalfWidth: 0.15,
        armsUp: true,
      }),
      300
    );
    expect(gate.getState()).toBe('disarmed');
  });

  it('observeLost disarms after the lost-timeout window', () => {
    const gate = new PushupArmingGate({
      countdownSeconds: 0,
      armHoldMs: 0,
      disarmAfterLostMs: 1500,
    });
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      0
    );
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      100
    );
    expect(gate.getState()).toBe('armed');
    gate.observeLost(200);
    expect(gate.getState()).toBe('armed');
    gate.observeLost(1800);
    expect(gate.getState()).toBe('disarmed');
  });

  it('forceDisarm clears the anchor and flips state to disarmed', () => {
    const gate = new PushupArmingGate({ countdownSeconds: 0, armHoldMs: 0 });
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      0
    );
    gate.observe(
      pushupFrame({ leftElbowDeg: 170, rightElbowDeg: 170, shoulderY: 0.4, hipY: 0.5 }),
      100
    );
    expect(gate.getState()).toBe('armed');
    gate.forceDisarm('phone-motion');
    expect(gate.getState()).toBe('disarmed');
    expect(gate.getAnchor()).toBeNull();
  });
});
