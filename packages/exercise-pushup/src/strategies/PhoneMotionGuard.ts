import { PoseLandmarkIndex, type PoseLandmark, type PoseLandmarks } from '@gym/pose';

import type { ArmingAnchor } from './PushupArmingGate.js';

/**
 * Tunable thresholds for {@link PhoneMotionGuard}. Measured against a
 * fixed baseline captured when {@link PushupArmingGate} armed, so the
 * guard answers "the phone moved" rather than "the person moved".
 *
 * In a real push-up the wrists stay almost planted while the shoulders
 * travel toward them; when the phone moves, every visible landmark
 * drifts in the same direction. The guard checks for that coherent
 * drift and ignores the normal rep motion where the shoulders fall
 * toward the wrists.
 */
export interface PhoneMotionGuardOptions {
  /**
   * Minimum magnitude (in normalised image units) of the coherent
   * shift the guard will flag. Below this everything is treated as
   * noise or natural rep motion. Default 0.08.
   */
  readonly coherentShiftThreshold: number;
  /**
   * Maximum allowed difference between the shoulder translation and
   * the wrist translation for the shift to count as "coherent". Below
   * this value the shoulders and wrists moved together (phone motion);
   * above it the body moved independently of the hands (a real rep).
   * Default 0.05.
   */
  readonly incoherenceTolerance: number;
  /**
   * Lower bound on the ratio of current shoulder width to the anchor
   * shoulder width. Values below this are treated as the phone zooming
   * out. Default 0.3.
   */
  readonly minShoulderWidthRatio: number;
  /**
   * Upper bound on the same ratio; values above it are treated as the
   * phone zooming in. Default 3. Set wide because side-view shoulder
   * width is small and noisy.
   */
  readonly maxShoulderWidthRatio: number;
  /**
   * Visibility floor applied to the landmarks the guard inspects.
   */
  readonly minVisibility: number;
  /**
   * Number of consecutive frames the guard must detect motion on
   * before reporting it. Default 3 at 30 fps is ~100 ms. Filters out
   * one-frame landmark snaps that MediaPipe sometimes produces when
   * re-detecting a pose after a short loss.
   */
  readonly consecutiveFramesRequired: number;
}

const DEFAULTS: PhoneMotionGuardOptions = {
  coherentShiftThreshold: 0.08,
  incoherenceTolerance: 0.05,
  // Shoulder-width ratios are intentionally very permissive: a real
  // side-view rep halves the apparent shoulder width as the torso
  // rotates, so using the ratio as a disarm signal would false-fire
  // every rep. The real phone-move signal is coherent translation of
  // shoulders AND wrists together, which the owner's fixtures never
  // trigger during real reps.
  minShoulderWidthRatio: 0.05,
  maxShoulderWidthRatio: 20,
  // Visibility floor is intentionally higher than the gate's (0.4):
  // a noisy low-visibility wrist jittering by 0.3 in x should not
  // contribute to the coherent-motion signal.
  minVisibility: 0.6,
  // Require the guard's own observations to agree for this many
  // consecutive frames before declaring motion. A single MediaPipe
  // re-detect after a pose gap routinely snaps landmarks to very
  // different positions than the anchor; requiring sustained agreement
  // filters those one-frame snaps out.
  consecutiveFramesRequired: 3,
};

/**
 * Observation returned by {@link PhoneMotionGuard.observe}.
 */
export interface PhoneMotionGuardResult {
  readonly motionDetected: boolean;
  readonly reason: string | null;
}

/**
 * Detects coherent camera-side movement by comparing shoulder and
 * wrist displacement vectors against an anchor captured at arming.
 * A real push-up translates the shoulders while the wrists stay
 * planted, so the two translation vectors disagree. A moving phone
 * translates every landmark in the same direction, so the vectors
 * agree and are larger than the noise floor.
 */
export class PhoneMotionGuard {
  private readonly options: PhoneMotionGuardOptions;
  private motionStreak: number = 0;

  public constructor(options: Partial<PhoneMotionGuardOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** Clear the running motion-frame streak. */
  public reset(): void {
    this.motionStreak = 0;
  }

  /**
   * Compare live landmarks to the arming anchor.
   *
   * Returns `{ motionDetected: false }` when the guard cannot evaluate
   * (missing visibility on a required landmark). A missing signal is
   * never treated as motion so a brief occlusion cannot nuke the set.
   */
  public observe(landmarks: PoseLandmarks, anchor: ArmingAnchor): PhoneMotionGuardResult {
    const perFrameMotion = this.perFrameMotion(landmarks, anchor);
    if (perFrameMotion) {
      this.motionStreak += 1;
      if (this.motionStreak >= this.options.consecutiveFramesRequired) {
        this.motionStreak = 0;
        return { motionDetected: true, reason: 'keep the phone still' };
      }
      return { motionDetected: false, reason: null };
    }
    this.motionStreak = 0;
    return { motionDetected: false, reason: null };
  }

  private perFrameMotion(landmarks: PoseLandmarks, anchor: ArmingAnchor): boolean {
    const leftShoulder = this.visible(landmarks[PoseLandmarkIndex.LeftShoulder]);
    const rightShoulder = this.visible(landmarks[PoseLandmarkIndex.RightShoulder]);
    if (leftShoulder !== null && rightShoulder !== null && anchor.shoulderWidth > 0.01) {
      const width = Math.hypot(leftShoulder.x - rightShoulder.x, leftShoulder.y - rightShoulder.y);
      const ratio = width / anchor.shoulderWidth;
      if (ratio < this.options.minShoulderWidthRatio) {
        return true;
      }
      if (ratio > this.options.maxShoulderWidthRatio) {
        return true;
      }
    }
    const shoulderShift = this.averageShift(
      this.visible(landmarks[PoseLandmarkIndex.LeftShoulder]),
      this.visible(landmarks[PoseLandmarkIndex.RightShoulder]),
      anchor.leftShoulder,
      anchor.rightShoulder
    );
    const wristShift = this.averageShift(
      this.visible(landmarks[PoseLandmarkIndex.LeftWrist]),
      this.visible(landmarks[PoseLandmarkIndex.RightWrist]),
      anchor.leftWrist,
      anchor.rightWrist
    );
    if (shoulderShift === null || wristShift === null) {
      return false;
    }
    const shoulderMag = Math.hypot(shoulderShift.x, shoulderShift.y);
    const wristMag = Math.hypot(wristShift.x, wristShift.y);
    const diff = Math.hypot(shoulderShift.x - wristShift.x, shoulderShift.y - wristShift.y);
    const bothMoved =
      shoulderMag > this.options.coherentShiftThreshold &&
      wristMag > this.options.coherentShiftThreshold;
    return bothMoved && diff <= this.options.incoherenceTolerance;
  }

  private averageShift(
    left: PoseLandmark | null,
    right: PoseLandmark | null,
    anchorLeft: { readonly x: number; readonly y: number } | null,
    anchorRight: { readonly x: number; readonly y: number } | null
  ): { readonly x: number; readonly y: number } | null {
    const samples: Array<{ x: number; y: number }> = [];
    if (left !== null && anchorLeft !== null) {
      samples.push({ x: left.x - anchorLeft.x, y: left.y - anchorLeft.y });
    }
    if (right !== null && anchorRight !== null) {
      samples.push({ x: right.x - anchorRight.x, y: right.y - anchorRight.y });
    }
    if (samples.length === 0) {
      return null;
    }
    let sumX = 0;
    let sumY = 0;
    for (const sample of samples) {
      sumX += sample.x;
      sumY += sample.y;
    }
    return { x: sumX / samples.length, y: sumY / samples.length };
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
