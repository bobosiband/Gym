import { PoseGeometry, PoseLandmarkIndex, type PoseLandmark, type PoseLandmarks } from '@gym/pose';

/**
 * Tunable thresholds for {@link PushupArmingGate}. Every value has a
 * doc comment so a future tuning pass never has to reach into the
 * body of the gate.
 *
 * The gate runs ahead of the per-view rep strategies and refuses to
 * count a thing until the user has demonstrated they are actually in
 * a push-up start position and holding still for a short moment. This
 * is what stops the detector from ticking up to three reps while the
 * phone is being placed on the floor.
 */
export interface PushupArmingGateOptions {
  /**
   * Seconds of countdown before arming is allowed to engage at all.
   * Default five seconds so setting the phone down is never counted.
   * The gate does not actually block arming until the countdown has
   * elapsed, so a slow setup on a cold session is still fine.
   */
  readonly countdownSeconds: number;
  /**
   * Milliseconds the user must hold a valid start position before the
   * gate flips to armed. Default 1000 ms per the owner brief.
   */
  readonly armHoldMs: number;
  /**
   * Smoothed-elbow angle at or above which an arm counts as "near
   * straight" for the start-position check. Default 150 degrees.
   */
  readonly straightArmDegrees: number;
  /**
   * Maximum movement (in normalised image units) the shoulder midpoint
   * or either wrist is allowed to drift during the arming hold window
   * before the hold is broken. Default 0.03.
   */
  readonly stillnessThreshold: number;
  /**
   * Maximum time (ms) without a pose observation before the gate
   * disarms. Default 1500 ms: a brief dropout during a rep is fine,
   * but a sustained loss means the user walked out of frame or the
   * camera lost everything.
   */
  readonly disarmAfterLostMs: number;
  /**
   * Visibility floor applied to every landmark the gate inspects.
   */
  readonly minVisibility: number;
  /**
   * How far a wrist must sit below its matching shoulder (in normalised
   * y units) for the gate to accept the frame as "wrists planted" when
   * the hips are not visible. Default 0.25. A sitting person reaching
   * forward typically has wrists at or just below shoulder height, so
   * a healthy threshold is the main separator from the sitting-lean
   * false-rep scenario the owner reproduced.
   */
  readonly wristBelowShoulderBy: number;
  /**
   * How far a wrist must sit below the hip line (in normalised y
   * units) for the gate to accept the frame as "wrists planted" when
   * the hips are visible. Default 0.08. In a plank the hands press
   * the floor below the hips; in a seated upright pose the wrists sit
   * near or above the hips.
   */
  readonly wristBelowHipBy: number;
  /**
   * While armed, if the shoulders rise above the planted wrists by
   * more than this value in normalised y units the user has clearly
   * left the pose (stood, sat up, kneeled up). The gate disarms.
   * Default 0.05.
   */
  readonly leavePoseShoulderAboveWristBy: number;
}

const DEFAULTS: PushupArmingGateOptions = {
  countdownSeconds: 5,
  armHoldMs: 1000,
  straightArmDegrees: 130,
  stillnessThreshold: 0.1,
  disarmAfterLostMs: 1500,
  minVisibility: 0.4,
  wristBelowShoulderBy: 0.15,
  wristBelowHipBy: 0.08,
  leavePoseShoulderAboveWristBy: 0.05,
};

/**
 * State the arming gate reports back through {@link PushupArmingGateResult}.
 *
 *  - `countdown`: initial grace period, nothing counts.
 *  - `waitingForPosition`: countdown elapsed, user is not in a valid
 *    start position yet.
 *  - `holding`: user is in position but the stillness hold has not
 *    elapsed (or the pose keeps breaking the hold).
 *  - `armed`: ready to count.
 *  - `disarmed`: previously armed, user left the pose or sat up. The
 *    detector has to re-arm before counting resumes.
 */
export type PushupArmingState =
  'countdown' | 'waitingForPosition' | 'holding' | 'armed' | 'disarmed';

/**
 * Observation returned by {@link PushupArmingGate.observe}. The
 * detector uses `armed` to decide whether to count; `message` is a
 * ready-to-display user-facing hint; `anchor` carries the wrist and
 * shoulder positions captured at the moment of arming so a downstream
 * {@link PhoneMotionGuard} can tell real reps from a moving phone.
 */
export interface PushupArmingGateResult {
  readonly state: PushupArmingState;
  readonly armed: boolean;
  readonly message: string;
  readonly anchor: ArmingAnchor | null;
}

/**
 * Wrist and shoulder positions captured the instant the gate armed.
 * Used by {@link PhoneMotionGuard} to detect camera-side motion vs
 * body-side motion.
 */
export interface ArmingAnchor {
  readonly leftShoulder: { readonly x: number; readonly y: number };
  readonly rightShoulder: { readonly x: number; readonly y: number };
  readonly leftWrist: { readonly x: number; readonly y: number } | null;
  readonly rightWrist: { readonly x: number; readonly y: number } | null;
  readonly shoulderWidth: number;
}

/**
 * View-independent arming gate for the push-up counter. Runs once per
 * frame; returns whether counting is allowed yet. Lives in its own
 * class so the front and side strategies stay small, and so future
 * exercises can plug in the same gate.
 */
export class PushupArmingGate {
  private readonly options: PushupArmingGateOptions;
  private state: PushupArmingState = 'countdown';
  private firstFrameMs: number | null = null;
  private holdStartedMs: number | null = null;
  private holdReferenceShoulder: { x: number; y: number } | null = null;
  private holdReferenceLeftWrist: { x: number; y: number } | null = null;
  private holdReferenceRightWrist: { x: number; y: number } | null = null;
  private lastObservedMs: number | null = null;
  private lastValidMs: number | null = null;
  private anchor: ArmingAnchor | null = null;

  public constructor(options: Partial<PushupArmingGateOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** Clear all gate state so the next call starts cold. */
  public reset(): void {
    this.state = 'countdown';
    this.firstFrameMs = null;
    this.holdStartedMs = null;
    this.holdReferenceShoulder = null;
    this.holdReferenceLeftWrist = null;
    this.holdReferenceRightWrist = null;
    this.lastObservedMs = null;
    this.lastValidMs = null;
    this.anchor = null;
  }

  /**
   * Externally force the gate to disarm. Used by callers (for example
   * the detector wiring the phone-motion guard) that know arming has
   * to be invalidated without a position change.
   */
  public forceDisarm(reason: 'phone-motion' | 'manual' = 'manual'): void {
    void reason;
    if (this.state === 'armed' || this.state === 'holding') {
      this.state = 'disarmed';
    }
    this.holdStartedMs = null;
    this.holdReferenceShoulder = null;
    this.holdReferenceLeftWrist = null;
    this.holdReferenceRightWrist = null;
    this.anchor = null;
  }

  /** Currently captured arming anchor, or null when not armed. */
  public getAnchor(): ArmingAnchor | null {
    return this.anchor;
  }

  /** Expose the current state for tests and UI without observing a frame. */
  public getState(): PushupArmingState {
    return this.state;
  }

  /** `true` when the gate is in a counting-allowed state. */
  public isArmed(): boolean {
    return this.state === 'armed';
  }

  /**
   * Called by the detector when the pose source has produced a frame
   * with no landmarks. A brief gap does not disarm; a sustained loss
   * past {@link disarmAfterLostMs} tears the arm down.
   */
  public observeLost(nowMs: number): PushupArmingGateResult {
    if (this.firstFrameMs === null) {
      this.firstFrameMs = nowMs;
    }
    this.holdStartedMs = null;
    this.holdReferenceShoulder = null;
    this.holdReferenceLeftWrist = null;
    this.holdReferenceRightWrist = null;
    if (this.state === 'armed') {
      if (this.lastValidMs !== null && nowMs - this.lastValidMs >= this.options.disarmAfterLostMs) {
        this.state = 'disarmed';
        this.anchor = null;
      }
    } else if (this.state === 'holding') {
      this.state = 'waitingForPosition';
    } else if (this.isStillInCountdown(nowMs)) {
      this.state = 'countdown';
    } else if (this.state !== 'disarmed') {
      this.state = 'waitingForPosition';
    }
    return this.result();
  }

  /**
   * Called by the detector on every real frame. Returns the current
   * arming state and (when armed) an {@link ArmingAnchor} the phone
   * motion guard can compare against on later frames.
   */
  public observe(landmarks: PoseLandmarks, nowMs: number): PushupArmingGateResult {
    if (this.firstFrameMs === null) {
      this.firstFrameMs = nowMs;
    }
    this.lastObservedMs = nowMs;
    const measurement = this.measure(landmarks);
    if (measurement !== null) {
      this.lastValidMs = nowMs;
    }
    if (this.isStillInCountdown(nowMs)) {
      this.state = 'countdown';
      this.holdStartedMs = null;
      this.holdReferenceShoulder = null;
      this.holdReferenceLeftWrist = null;
      this.holdReferenceRightWrist = null;
      return this.result();
    }
    if (this.state === 'armed') {
      // Already armed: only disarm on clearly leaving the pose, or on
      // a sustained dropout where the pose source fed us frames with
      // no visible shoulders. A single bent-arm frame mid-rep must
      // never disarm.
      if (measurement !== null && this.hasLeftPose(measurement)) {
        this.forceDisarm('manual');
        return this.result();
      }
      if (
        measurement === null &&
        this.lastValidMs !== null &&
        nowMs - this.lastValidMs >= this.options.disarmAfterLostMs
      ) {
        this.forceDisarm('manual');
      }
      return this.result();
    }
    if (measurement === null || !this.isStartPosition(measurement)) {
      this.state = this.state === 'disarmed' ? 'disarmed' : 'waitingForPosition';
      this.holdStartedMs = null;
      this.holdReferenceShoulder = null;
      this.holdReferenceLeftWrist = null;
      this.holdReferenceRightWrist = null;
      return this.result();
    }
    const current = measurement;
    if (this.holdStartedMs === null || this.holdReferenceShoulder === null) {
      this.holdStartedMs = nowMs;
      this.holdReferenceShoulder = current.shoulderCentroid;
      this.holdReferenceLeftWrist = current.leftWrist;
      this.holdReferenceRightWrist = current.rightWrist;
      this.state = 'holding';
      return this.result();
    }
    const drift = this.drift(current);
    if (drift > this.options.stillnessThreshold) {
      this.holdStartedMs = nowMs;
      this.holdReferenceShoulder = current.shoulderCentroid;
      this.holdReferenceLeftWrist = current.leftWrist;
      this.holdReferenceRightWrist = current.rightWrist;
      this.state = 'holding';
      return this.result();
    }
    if (nowMs - this.holdStartedMs >= this.options.armHoldMs) {
      this.state = 'armed';
      this.anchor = {
        leftShoulder: current.leftShoulder,
        rightShoulder: current.rightShoulder,
        leftWrist: current.leftWrist,
        rightWrist: current.rightWrist,
        shoulderWidth: current.shoulderWidth,
      };
    }
    return this.result();
  }

  private result(): PushupArmingGateResult {
    return {
      state: this.state,
      armed: this.state === 'armed',
      message: this.messageFor(this.state),
      anchor: this.anchor,
    };
  }

  private messageFor(state: PushupArmingState): string {
    switch (state) {
      case 'countdown':
        return 'Get ready';
      case 'waitingForPosition':
        return 'Get into position';
      case 'holding':
        return 'Hold still';
      case 'armed':
        return 'Ready';
      case 'disarmed':
        return 'Get back into position';
    }
  }

  private isStillInCountdown(nowMs: number): boolean {
    if (this.firstFrameMs === null) {
      return this.options.countdownSeconds > 0;
    }
    return nowMs - this.firstFrameMs < this.options.countdownSeconds * 1000;
  }

  private isStartPosition(m: Measurement): boolean {
    const straightArm =
      (m.leftArmAngle !== null && m.leftArmAngle >= this.options.straightArmDegrees) ||
      (m.rightArmAngle !== null && m.rightArmAngle >= this.options.straightArmDegrees);
    if (!straightArm) {
      return false;
    }
    // Hips visible: require wrists clearly below the hip line. In a
    // plank the hands press the floor below the hips; sitting upright
    // puts the wrists at hip level or higher. Front-view foreshortening
    // makes shoulder-hip tilt a poor signal (planks and seated users
    // both land near 90 degrees in image space), so the wrist-vs-hip
    // check is the robust alternative.
    if (m.hipLineY !== null) {
      const leftOk =
        m.leftWrist !== null && m.leftWrist.y - m.hipLineY >= this.options.wristBelowHipBy;
      const rightOk =
        m.rightWrist !== null && m.rightWrist.y - m.hipLineY >= this.options.wristBelowHipBy;
      if (!(leftOk || rightOk)) {
        return false;
      }
      return true;
    }
    // Hips hidden: fall back to wrist-vs-shoulder with a larger margin.
    // A floor-camera framing drops wrists well below shoulders in a
    // real push-up; a seated reach rarely clears the margin.
    const leftOk =
      m.leftWrist !== null && m.leftWrist.y - m.leftShoulder.y >= this.options.wristBelowShoulderBy;
    const rightOk =
      m.rightWrist !== null &&
      m.rightWrist.y - m.rightShoulder.y >= this.options.wristBelowShoulderBy;
    if (!(leftOk || rightOk)) {
      return false;
    }
    return true;
  }

  private hasLeftPose(m: Measurement): boolean {
    // Any visible wrist well above its matching shoulder means the
    // person is upright (standing, sitting up, kneeling up). A single
    // visible wrist is enough because the owner's floor-camera framing
    // routinely crops one arm.
    const leftLeft =
      m.leftWrist !== null &&
      m.leftShoulder.y - m.leftWrist.y >= this.options.leavePoseShoulderAboveWristBy;
    const rightLeft =
      m.rightWrist !== null &&
      m.rightShoulder.y - m.rightWrist.y >= this.options.leavePoseShoulderAboveWristBy;
    return leftLeft || rightLeft;
  }

  private drift(m: Measurement): number {
    let drift = 0;
    if (this.holdReferenceShoulder !== null) {
      drift = Math.max(
        drift,
        Math.hypot(
          m.shoulderCentroid.x - this.holdReferenceShoulder.x,
          m.shoulderCentroid.y - this.holdReferenceShoulder.y
        )
      );
    }
    if (this.holdReferenceLeftWrist !== null && m.leftWrist !== null) {
      drift = Math.max(
        drift,
        Math.hypot(
          m.leftWrist.x - this.holdReferenceLeftWrist.x,
          m.leftWrist.y - this.holdReferenceLeftWrist.y
        )
      );
    }
    if (this.holdReferenceRightWrist !== null && m.rightWrist !== null) {
      drift = Math.max(
        drift,
        Math.hypot(
          m.rightWrist.x - this.holdReferenceRightWrist.x,
          m.rightWrist.y - this.holdReferenceRightWrist.y
        )
      );
    }
    return drift;
  }

  private measure(landmarks: PoseLandmarks): Measurement | null {
    const leftShoulder = this.visible(landmarks[PoseLandmarkIndex.LeftShoulder]);
    const rightShoulder = this.visible(landmarks[PoseLandmarkIndex.RightShoulder]);
    if (leftShoulder === null || rightShoulder === null) {
      return null;
    }
    const leftElbow = this.visible(landmarks[PoseLandmarkIndex.LeftElbow]);
    const leftWristLm = this.visible(landmarks[PoseLandmarkIndex.LeftWrist]);
    const rightElbow = this.visible(landmarks[PoseLandmarkIndex.RightElbow]);
    const rightWristLm = this.visible(landmarks[PoseLandmarkIndex.RightWrist]);
    const leftArmAngle =
      leftElbow !== null && leftWristLm !== null
        ? PoseGeometry.jointAngleDegrees(leftShoulder, leftElbow, leftWristLm)
        : null;
    const rightArmAngle =
      rightElbow !== null && rightWristLm !== null
        ? PoseGeometry.jointAngleDegrees(rightShoulder, rightElbow, rightWristLm)
        : null;
    const leftHip = this.visible(landmarks[PoseLandmarkIndex.LeftHip]);
    const rightHip = this.visible(landmarks[PoseLandmarkIndex.RightHip]);
    let hipLineY: number | null = null;
    if (leftHip !== null && rightHip !== null) {
      hipLineY = Math.min(leftHip.y, rightHip.y);
    } else if (leftHip !== null) {
      hipLineY = leftHip.y;
    } else if (rightHip !== null) {
      hipLineY = rightHip.y;
    }
    return {
      leftShoulder: { x: leftShoulder.x, y: leftShoulder.y },
      rightShoulder: { x: rightShoulder.x, y: rightShoulder.y },
      shoulderCentroid: {
        x: (leftShoulder.x + rightShoulder.x) / 2,
        y: (leftShoulder.y + rightShoulder.y) / 2,
      },
      shoulderWidth: Math.hypot(leftShoulder.x - rightShoulder.x, leftShoulder.y - rightShoulder.y),
      leftWrist: leftWristLm !== null ? { x: leftWristLm.x, y: leftWristLm.y } : null,
      rightWrist: rightWristLm !== null ? { x: rightWristLm.x, y: rightWristLm.y } : null,
      leftArmAngle,
      rightArmAngle,
      hipLineY,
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

interface Measurement {
  readonly leftShoulder: { readonly x: number; readonly y: number };
  readonly rightShoulder: { readonly x: number; readonly y: number };
  readonly shoulderCentroid: { readonly x: number; readonly y: number };
  readonly shoulderWidth: number;
  readonly leftWrist: { readonly x: number; readonly y: number } | null;
  readonly rightWrist: { readonly x: number; readonly y: number } | null;
  readonly leftArmAngle: number | null;
  readonly rightArmAngle: number | null;
  readonly hipLineY: number | null;
}
