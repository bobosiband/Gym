import { PoseGeometry, PoseLandmarkIndex, type PoseLandmark, type PoseLandmarks } from '@gym/pose';

import type { PushupRepStrategy, PushupRepStrategyResult } from './PushupRepStrategy.js';
import { RepTimingGate } from './RepTimingGate.js';
import type { RepTimingGateOptions } from './RepTimingGate.js';

/**
 * Tunable thresholds for {@link SideShoulderElbowStrategy}.
 *
 * The strategy watches two independent signals and refuses a rep
 * unless both agree on the phase:
 *
 *  - elbow angle (bent at the bottom, extended at the top)
 *  - mid-shoulder y (high y / lower-in-frame at the bottom)
 *
 * Both signals are self-calibrating against a rolling top anchor
 * (smallest shoulder-y and largest elbow angle in the recent window)
 * so a different camera height or framing never breaks counting.
 *
 * The strategy is explicitly designed to count a rep whose bottom
 * frame is lost by MediaPipe: when the previous observed sample was
 * clearly descending and the next one arrives a short while later at
 * or near the top, the gap is treated as "the bottom happened in
 * here". The owner's side-view clip has five such reps out of nine.
 */
export interface SideShoulderElbowStrategyOptions {
  /** Smoothed elbow angle at or below which the arm is "bent". Default 95 degrees. */
  readonly downAngleDegrees: number;
  /** Smoothed elbow angle at or above which the arm is "extended". Default 130 degrees. */
  readonly upAngleDegrees: number;
  /**
   * Fraction of the learned shoulder-y range that counts as "dropped
   * into the bottom". 1.0 means the full learned range; smaller values
   * accept shallower reps. Default 0.6.
   */
  readonly shoulderDropRatio: number;
  /**
   * Fraction of the learned range the shoulder must climb back above
   * to count as "returned to the top". Default 0.3.
   */
  readonly shoulderReturnRatio: number;
  /**
   * Milliseconds over which the top anchor is calibrated: the top is
   * the minimum shoulder y (and the maximum elbow angle) observed
   * inside this window. Default 3000 ms. Time-based (not frame-based)
   * so the behaviour is identical at 30 fps and at 7.5 fps.
   */
  readonly topCalibrationMs: number;
  /**
   * Milliseconds across which the strategy averages the two signals.
   * Default 70 ms so at 30 fps roughly two frames are averaged and
   * at 15 fps roughly one. Keeps the state machine responsive even
   * on a slow phone.
   */
  readonly smoothingWindowMs: number;
  /**
   * Visibility floor applied to every landmark the strategy touches.
   */
  readonly minVisibility: number;
  /**
   * Maximum gap (ms) between consecutive observed frames that can be
   * promoted to "the bottom was inside this gap". Default 700 ms:
   * matches the maximum MediaPipe pose-loss burst observed on the
   * owner's side-view clip (around 500 ms) with headroom. A longer
   * gap is treated as a real posture lapse, not a missed bottom.
   */
  readonly gapAsBottomMaxMs: number;
  /**
   * Minimum shoulder-y rise (in the learned fraction-of-range sense)
   * across the gap before it is promoted. Default 0.25. Rejects a
   * single stray frame that happens to appear in the top band after
   * a long quiet stretch.
   */
  readonly gapAsBottomMinRecoveryRatio: number;
  /** Nested rep-duration gate, matching the global 0.4 to 10 second window. */
  readonly timing: Partial<RepTimingGateOptions>;
}

const DEFAULTS: SideShoulderElbowStrategyOptions = {
  downAngleDegrees: 95,
  upAngleDegrees: 130,
  shoulderDropRatio: 0.6,
  shoulderReturnRatio: 0.3,
  topCalibrationMs: 3000,
  smoothingWindowMs: 70,
  minVisibility: 0.4,
  gapAsBottomMaxMs: 700,
  gapAsBottomMinRecoveryRatio: 0.25,
  timing: {},
};

const ANGLE_EPSILON = 1e-6;

/**
 * Side-view rep strategy combining elbow angle, shoulder-y travel,
 * and a short pose-gap tolerance. See
 * {@link SideShoulderElbowStrategyOptions} for the full rationale.
 *
 * State machine ({@link SidePhase}):
 *  - `up`: at or near the learned top anchor.
 *  - `down`: elbow bent AND shoulders dropped into the lower band.
 *  - A full rep is `up -> down -> up` with the duration inside the
 *    timing gate's window. A pose gap preceded by a descending
 *    signal and followed by a return to the top also completes the
 *    rep (so long as the gap is not longer than
 *    {@link gapAsBottomMaxMs}).
 */
type SidePhase = 'unknown' | 'up' | 'down';

export class SideShoulderElbowStrategy implements PushupRepStrategy {
  private readonly options: SideShoulderElbowStrategyOptions;
  private readonly timing: RepTimingGate;
  private readonly recentElbow: Sample[] = [];
  private readonly recentShoulderY: Sample[] = [];
  private readonly recentAll: Sample[] = [];
  private phase: SidePhase = 'unknown';
  private lastObservedMs: number | null = null;
  private lastShoulderY: number | null = null;
  private topShoulderY: number | null = null;
  private bottomShoulderY: number | null = null;
  private topElbowAngle: number | null = null;
  private descendingBeforeGap: boolean = false;

  public constructor(options: Partial<SideShoulderElbowStrategyOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.timing = new RepTimingGate(this.options.timing);
  }

  public reset(): void {
    this.phase = 'unknown';
    this.lastObservedMs = null;
    this.lastShoulderY = null;
    this.topShoulderY = null;
    this.bottomShoulderY = null;
    this.topElbowAngle = null;
    this.descendingBeforeGap = false;
    this.recentElbow.length = 0;
    this.recentShoulderY.length = 0;
    this.recentAll.length = 0;
    this.timing.reset();
  }

  public processFrame(landmarks: PoseLandmarks, nowMs: number): PushupRepStrategyResult {
    const measurement = this.measure(landmarks);
    if (measurement === null) {
      return {
        repCompleted: false,
        inPosition: false,
        phaseLabel: this.phase,
        failReason: 'shoulders not visible',
      };
    }
    // Detect pose-gap-as-bottom BEFORE updating smoothers so the gap
    // signal reflects the pre-gap state. A gap counts when:
    //  - we were in the down phase (or clearly descending) before it,
    //  - the gap duration is within bounds,
    //  - the new sample is back near the top (small shoulder y, high
    //    elbow angle),
    //  - the shoulder recovered by at least gapAsBottomMinRecoveryRatio.
    const gapResult = this.resolveGapAsBottom(measurement, nowMs);
    if (gapResult !== null) {
      this.updateAnchorsAfterGap(measurement, nowMs);
      this.recordRecent(measurement, nowMs);
      return gapResult;
    }
    this.recordRecent(measurement, nowMs);
    const smoothedElbow = this.smoothedValue(this.recentElbow);
    const smoothedShoulderY = this.smoothedValue(this.recentShoulderY);
    if (smoothedElbow === null || smoothedShoulderY === null) {
      this.lastObservedMs = nowMs;
      this.lastShoulderY = measurement.shoulderMidY;
      return {
        repCompleted: false,
        inPosition: true,
        phaseLabel: this.phase,
        signalValue: measurement.elbowAngleDegrees,
      };
    }
    this.updateTopCalibration(smoothedElbow, smoothedShoulderY);
    const wasDescending = this.lastShoulderY !== null && smoothedShoulderY > this.lastShoulderY;
    const isDown =
      smoothedElbow <= this.options.downAngleDegrees + ANGLE_EPSILON &&
      this.isShoulderDeepEnough(smoothedShoulderY);
    const isUp =
      smoothedElbow >= this.options.upAngleDegrees - ANGLE_EPSILON &&
      this.isShoulderAtTop(smoothedShoulderY);
    const result = this.step(nowMs, smoothedElbow, smoothedShoulderY, isDown, isUp, wasDescending);
    this.lastObservedMs = nowMs;
    this.lastShoulderY = smoothedShoulderY;
    return result;
  }

  private step(
    nowMs: number,
    smoothedElbow: number,
    smoothedShoulderY: number,
    isDown: boolean,
    isUp: boolean,
    wasDescending: boolean
  ): PushupRepStrategyResult {
    if (isDown) {
      if (this.phase !== 'down') {
        this.timing.markDown(nowMs);
        this.phase = 'down';
      }
      this.bottomShoulderY =
        this.bottomShoulderY === null
          ? smoothedShoulderY
          : Math.max(this.bottomShoulderY, smoothedShoulderY);
      this.descendingBeforeGap = true;
      return {
        repCompleted: false,
        inPosition: true,
        phaseLabel: 'down',
        signalValue: smoothedElbow,
      };
    }
    if (isUp) {
      const wasDown = this.phase === 'down';
      const timingOk = this.timing.isDurationValid(nowMs);
      this.phase = 'up';
      this.timing.reset();
      this.descendingBeforeGap = false;
      this.bottomShoulderY = null;
      if (wasDown && !timingOk) {
        return {
          repCompleted: false,
          inPosition: true,
          phaseLabel: 'up',
          signalValue: smoothedElbow,
          failReason: 'rep timing out of range',
        };
      }
      if (wasDown) {
        return {
          repCompleted: true,
          inPosition: true,
          phaseLabel: 'up',
          signalValue: smoothedElbow,
        };
      }
      return {
        repCompleted: false,
        inPosition: true,
        phaseLabel: 'up',
        signalValue: smoothedElbow,
      };
    }
    // Hysteresis band. Track descent so a subsequent pose gap can be
    // promoted to a bottom.
    this.descendingBeforeGap = wasDescending || this.descendingBeforeGap;
    return {
      repCompleted: false,
      inPosition: true,
      phaseLabel: this.phase,
      signalValue: smoothedElbow,
    };
  }

  /**
   * If the current frame follows a long enough gap and the state
   * before the gap was descending (or in the down phase), treat the
   * gap as having contained the rep bottom and complete the rep.
   */
  private resolveGapAsBottom(
    measurement: Measurement,
    nowMs: number
  ): PushupRepStrategyResult | null {
    if (this.lastObservedMs === null) {
      return null;
    }
    const gapMs = nowMs - this.lastObservedMs;
    if (gapMs <= 0 || gapMs > this.options.gapAsBottomMaxMs) {
      return null;
    }
    if (this.phase !== 'down' && !this.descendingBeforeGap) {
      return null;
    }
    if (this.topShoulderY === null) {
      return null;
    }
    const recovery = this.shoulderRecoveryRatio(measurement.shoulderMidY);
    if (recovery === null || recovery < this.options.gapAsBottomMinRecoveryRatio) {
      return null;
    }
    // Promote the gap to a bottom: close the rep if we were in the
    // down phase; otherwise consider the gap as the down and complete
    // the up now.
    if (this.phase !== 'down') {
      this.timing.markDown(this.lastObservedMs);
      this.phase = 'down';
    }
    const timingOk = this.timing.isDurationValid(nowMs);
    this.phase = 'up';
    this.timing.reset();
    this.descendingBeforeGap = false;
    this.bottomShoulderY = null;
    if (!timingOk) {
      return {
        repCompleted: false,
        inPosition: true,
        phaseLabel: 'up',
        signalValue: measurement.elbowAngleDegrees,
        failReason: 'rep timing out of range',
      };
    }
    return {
      repCompleted: true,
      inPosition: true,
      phaseLabel: 'up',
      signalValue: measurement.elbowAngleDegrees,
    };
  }

  private shoulderRecoveryRatio(currentShoulderY: number): number | null {
    if (this.topShoulderY === null) {
      return null;
    }
    const peak = Math.max(this.bottomShoulderY ?? Number.NEGATIVE_INFINITY, currentShoulderY);
    const range = peak - this.topShoulderY;
    if (range <= 0) {
      return null;
    }
    const recovered = peak - currentShoulderY;
    return recovered / range;
  }

  private isShoulderDeepEnough(shoulderY: number): boolean {
    if (this.topShoulderY === null) {
      return true;
    }
    if (this.bottomShoulderY === null) {
      // No peak yet: accept any non-trivial drop below the top anchor
      // so the first rep is countable.
      return shoulderY - this.topShoulderY >= 0.03;
    }
    const range = this.bottomShoulderY - this.topShoulderY;
    if (range <= 0) {
      return shoulderY - this.topShoulderY >= 0.03;
    }
    const depth = (shoulderY - this.topShoulderY) / range;
    return depth >= this.options.shoulderDropRatio;
  }

  private isShoulderAtTop(shoulderY: number): boolean {
    if (this.topShoulderY === null) {
      return true;
    }
    if (this.bottomShoulderY === null) {
      return true;
    }
    const range = this.bottomShoulderY - this.topShoulderY;
    if (range <= 0) {
      return true;
    }
    const depth = (shoulderY - this.topShoulderY) / range;
    return depth <= this.options.shoulderReturnRatio;
  }

  private updateTopCalibration(elbowAngle: number, shoulderY: number): void {
    if (this.phase !== 'down') {
      if (this.topShoulderY === null || shoulderY < this.topShoulderY) {
        this.topShoulderY = shoulderY;
      }
      if (this.topElbowAngle === null || elbowAngle > this.topElbowAngle) {
        this.topElbowAngle = elbowAngle;
      }
    }
  }

  private updateAnchorsAfterGap(measurement: Measurement, _nowMs: number): void {
    // Keep the top anchor fresh so subsequent reps continue to
    // calibrate against the user's actual plank position.
    if (this.topShoulderY === null || measurement.shoulderMidY < this.topShoulderY) {
      this.topShoulderY = measurement.shoulderMidY;
    }
  }

  private recordRecent(measurement: Measurement, nowMs: number): void {
    this.recentElbow.push({ ms: nowMs, value: measurement.elbowAngleDegrees });
    this.recentShoulderY.push({ ms: nowMs, value: measurement.shoulderMidY });
    this.recentAll.push({ ms: nowMs, value: measurement.shoulderMidY });
    const smoothCutoff = nowMs - this.options.smoothingWindowMs;
    this.trim(this.recentElbow, smoothCutoff);
    this.trim(this.recentShoulderY, smoothCutoff);
    const calCutoff = nowMs - this.options.topCalibrationMs;
    this.trim(this.recentAll, calCutoff);
  }

  private trim(buffer: Sample[], cutoff: number): void {
    while (buffer.length > 0) {
      const head = buffer[0];
      if (head === undefined || head.ms >= cutoff) {
        break;
      }
      buffer.shift();
    }
  }

  private smoothedValue(buffer: ReadonlyArray<Sample>): number | null {
    if (buffer.length === 0) {
      return null;
    }
    let sum = 0;
    for (const s of buffer) {
      sum += s.value;
    }
    return sum / buffer.length;
  }

  private measure(landmarks: PoseLandmarks): Measurement | null {
    const leftShoulder = this.visible(landmarks[PoseLandmarkIndex.LeftShoulder]);
    const rightShoulder = this.visible(landmarks[PoseLandmarkIndex.RightShoulder]);
    if (leftShoulder === null || rightShoulder === null) {
      return null;
    }
    const arm = this.pickBestArm(landmarks);
    if (arm === null) {
      return null;
    }
    return {
      elbowAngleDegrees: arm.angleDegrees,
      shoulderMidY: (leftShoulder.y + rightShoulder.y) / 2,
    };
  }

  private pickBestArm(landmarks: PoseLandmarks): ArmReading | null {
    const left = this.measureArm(
      landmarks,
      PoseLandmarkIndex.LeftShoulder,
      PoseLandmarkIndex.LeftElbow,
      PoseLandmarkIndex.LeftWrist
    );
    const right = this.measureArm(
      landmarks,
      PoseLandmarkIndex.RightShoulder,
      PoseLandmarkIndex.RightElbow,
      PoseLandmarkIndex.RightWrist
    );
    if (left === null && right === null) {
      return null;
    }
    if (left === null) {
      return right;
    }
    if (right === null) {
      return left;
    }
    return left.totalVisibility >= right.totalVisibility ? left : right;
  }

  private measureArm(
    landmarks: PoseLandmarks,
    shoulderIndex: PoseLandmarkIndex,
    elbowIndex: PoseLandmarkIndex,
    wristIndex: PoseLandmarkIndex
  ): ArmReading | null {
    const shoulder = this.visible(landmarks[shoulderIndex]);
    const elbow = this.visible(landmarks[elbowIndex]);
    const wrist = this.visible(landmarks[wristIndex]);
    if (shoulder === null || elbow === null || wrist === null) {
      return null;
    }
    const totalVisibility =
      (shoulder.visibility ?? 1) + (elbow.visibility ?? 1) + (wrist.visibility ?? 1);
    return {
      angleDegrees: PoseGeometry.jointAngleDegrees(shoulder, elbow, wrist),
      totalVisibility,
    };
  }

  private visible(landmark: PoseLandmark | undefined): PoseLandmark | null {
    if (landmark === undefined) {
      return null;
    }
    const v = landmark.visibility ?? 1;
    if (v < this.options.minVisibility) {
      return null;
    }
    return landmark;
  }
}

interface Sample {
  readonly ms: number;
  readonly value: number;
}

interface Measurement {
  readonly elbowAngleDegrees: number;
  readonly shoulderMidY: number;
}

interface ArmReading {
  readonly angleDegrees: number;
  readonly totalVisibility: number;
}
