import type { PoseLandmarks, RepDetector, RepObservation } from '@gym/pose';

import { FrontShoulderSignalStrategy } from './strategies/FrontShoulderSignalStrategy.js';
import type { FrontShoulderSignalStrategyOptions } from './strategies/FrontShoulderSignalStrategy.js';
import { PhoneMotionGuard } from './strategies/PhoneMotionGuard.js';
import type { PhoneMotionGuardOptions } from './strategies/PhoneMotionGuard.js';
import { PostureHoldTolerance } from './strategies/PostureHoldTolerance.js';
import type { PostureHoldToleranceOptions } from './strategies/PostureHoldTolerance.js';
import { PushupArmingGate } from './strategies/PushupArmingGate.js';
import type { PushupArmingGateOptions, PushupArmingState } from './strategies/PushupArmingGate.js';
import type { PushupRepStrategy, PushupRepStrategyResult } from './strategies/PushupRepStrategy.js';
import type { PushupViewKind } from './strategies/PushupViewKind.js';
import { SideArmElbowStrategy } from './strategies/SideArmElbowStrategy.js';
import type { SideArmElbowStrategyOptions } from './strategies/SideArmElbowStrategy.js';
import { SideShoulderElbowStrategy } from './strategies/SideShoulderElbowStrategy.js';
import type { SideShoulderElbowStrategyOptions } from './strategies/SideShoulderElbowStrategy.js';
import { ViewDetector } from './strategies/ViewDetector.js';
import type { ViewDetectorOptions } from './strategies/ViewDetector.js';

/**
 * Phase label the detector reports back through
 * {@link RepObservation.phaseLabel}. `pause` signals that posture has
 * lapsed for longer than {@link PostureHoldToleranceOptions.pauseAfterMs}
 * and reps are no longer being counted; `dropout` covers a shorter
 * out-of-position wobble where the previous phase is held and the
 * in-progress rep is preserved.
 */
export type StrictPushupPhase = 'unknown' | 'up' | 'down' | 'pause' | 'dropout';

/**
 * Tunable thresholds for {@link StrictPushupRepDetector}.
 *
 * The detector is a router: it picks between {@link FrontShoulderSignalStrategy}
 * and {@link SideArmElbowStrategy} based on the live {@link ViewDetector}
 * reading. Per-strategy thresholds live under {@link front} and
 * {@link side}; shared knobs (view detection, posture hold tolerance,
 * arming gate, phone motion guard, injected clock) live at the top
 * level.
 */
export interface StrictPushupRepDetectorOptions {
  /** Overrides passed through to the legacy elbow-only side strategy. */
  readonly side: Partial<SideArmElbowStrategyOptions>;
  /** Overrides passed through to the combined-signal side strategy (default). */
  readonly sideCombined: Partial<SideShoulderElbowStrategyOptions>;
  /**
   * Which side-view strategy to use. Defaults to the
   * `shoulder-elbow-combined` strategy from
   * {@link SideShoulderElbowStrategy}, which treats a short pose gap
   * after a descent as a possible bottom and recovers reps the old
   * elbow-only strategy lost. Switch back to `elbow-only` for
   * contexts where the old strategy's behaviour is needed.
   */
  readonly sideStrategyKind: 'elbow-only' | 'shoulder-elbow-combined';
  /** Overrides passed through to the front-view rep strategy. */
  readonly front: Partial<FrontShoulderSignalStrategyOptions>;
  /** Overrides passed through to {@link ViewDetector}. */
  readonly view: Partial<ViewDetectorOptions>;
  /** Overrides passed through to {@link PostureHoldTolerance}. */
  readonly postureHold: Partial<PostureHoldToleranceOptions>;
  /** Overrides passed through to the view-independent {@link PushupArmingGate}. */
  readonly arming: Partial<PushupArmingGateOptions>;
  /** Overrides passed through to {@link PhoneMotionGuard}. */
  readonly phoneMotion: Partial<PhoneMotionGuardOptions>;
  /** Clock used for rep timing and posture-hold tolerance. */
  readonly now: () => number;
}

const DEFAULTS: StrictPushupRepDetectorOptions = {
  side: {},
  sideCombined: {},
  sideStrategyKind: 'shoulder-elbow-combined',
  front: {},
  view: {},
  postureHold: {},
  arming: {},
  phoneMotion: {},
  now: () => Date.now(),
};

/**
 * Push-up rep detector that works from both FRONT and SIDE camera
 * views. Picks the right rep strategy based on {@link ViewDetector}
 * and routes every frame through it; the strategy owns its own
 * state machine, calibration, and thresholds. A shared
 * {@link PostureHoldTolerance} absorbs short out-of-position wobbles
 * so a one-frame miss does not kill an in-progress rep.
 *
 * Every frame first passes through the view-independent
 * {@link PushupArmingGate}. Until the gate is armed the detector does
 * not count anything, no matter how strong the per-view signal looks:
 * this is what stops a phone placement from counting as three reps.
 * Once armed, {@link PhoneMotionGuard} watches for coherent landmark
 * drift that means the phone itself moved and disarms when it sees
 * that.
 *
 * Posture failures surface as `failReason` on the observation so the
 * UI can tell the user why a rep was rejected ("go lower", "lock out
 * at the top", "get into position") instead of silently refusing to
 * count.
 */
export class StrictPushupRepDetector implements RepDetector {
  private readonly options: StrictPushupRepDetectorOptions;
  private readonly viewDetector: ViewDetector;
  private readonly frontStrategy: PushupRepStrategy;
  private readonly sideStrategy: PushupRepStrategy;
  private readonly postureHold: PostureHoldTolerance;
  private readonly armingGate: PushupArmingGate;
  private readonly phoneMotionGuard: PhoneMotionGuard;
  private phase: StrictPushupPhase = 'unknown';

  public constructor(options: Partial<StrictPushupRepDetectorOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.viewDetector = new ViewDetector(this.options.view);
    this.frontStrategy = new FrontShoulderSignalStrategy(this.options.front);
    this.sideStrategy =
      this.options.sideStrategyKind === 'elbow-only'
        ? new SideArmElbowStrategy(this.options.side)
        : new SideShoulderElbowStrategy(this.options.sideCombined);
    this.postureHold = new PostureHoldTolerance(this.options.postureHold);
    this.armingGate = new PushupArmingGate(this.options.arming);
    this.phoneMotionGuard = new PhoneMotionGuard(this.options.phoneMotion);
  }

  public reset(): void {
    this.phase = 'unknown';
    this.viewDetector.reset();
    this.frontStrategy.reset();
    this.sideStrategy.reset();
    this.postureHold.reset();
    this.armingGate.reset();
    this.phoneMotionGuard.reset();
  }

  public processFrame(landmarks: PoseLandmarks): RepObservation {
    const nowMs = this.options.now();
    const arming = this.armingGate.observe(landmarks, nowMs);
    // Phone motion check runs only when armed: pre-arm drift is the
    // user getting into position, not the phone moving.
    if (arming.armed && arming.anchor !== null) {
      const motion = this.phoneMotionGuard.observe(landmarks, arming.anchor);
      if (motion.motionDetected) {
        this.armingGate.forceDisarm('phone-motion');
        this.resetViewStrategies();
        this.phase = 'unknown';
        return {
          repCompleted: false,
          phaseLabel: 'unknown',
          failReason: motion.reason ?? 'keep the phone still',
          armingState: this.armingGate.getState(),
          posePresent: true,
        };
      }
    }
    const view = this.viewDetector.observe(landmarks);
    if (!arming.armed) {
      // Advance the view detector so it is ready the moment the gate
      // arms, but do not run the rep strategy and do not report a
      // repCompleted on any frame before arm. Report `pause` when the
      // gate has just torn down after being armed, matching the
      // legacy `pause` semantic ("counting is suspended").
      this.resetViewStrategies();
      this.phase = arming.state === 'disarmed' ? 'pause' : 'unknown';
      return {
        repCompleted: false,
        phaseLabel: this.phase,
        view,
        failReason: arming.message,
        armingState: arming.state,
        posePresent: true,
      };
    }
    const strategy = this.pickStrategy(view);
    const result = strategy.processFrame(landmarks, nowMs);
    if (!result.inPosition) {
      const paused = this.postureHold.observeMiss(nowMs);
      if (paused) {
        this.phase = 'pause';
        this.frontStrategy.reset();
        this.sideStrategy.reset();
        return withOptional(
          {
            repCompleted: false,
            phaseLabel: 'pause',
            view,
            armingState: arming.state,
            posePresent: true,
          },
          result
        );
      }
      return withOptional(
        {
          repCompleted: false,
          phaseLabel: 'dropout',
          view,
          armingState: arming.state,
          posePresent: true,
        },
        result
      );
    }
    this.postureHold.observeOk();
    this.phase = result.phaseLabel;
    return withOptional(
      {
        repCompleted: result.repCompleted,
        phaseLabel: result.phaseLabel,
        view,
        armingState: arming.state,
        posePresent: true,
      },
      result
    );
  }

  /**
   * Handle a frame where the pose source produced no landmarks. Keeps
   * the phase and the strategy state intact so a short gap during a
   * rep bottom does not kill the in-progress rep; disarms when the
   * gap lasts past the arming gate's grace window, and advances the
   * posture-hold watchdog so a sustained landmark loss flips to
   * `pause` the same way an in-view out-of-posture streak does.
   */
  public onPoseLost(nowMs: number): RepObservation {
    const arming = this.armingGate.observeLost(nowMs);
    const paused = this.postureHold.observeMiss(nowMs);
    if (paused) {
      this.phase = 'pause';
      this.frontStrategy.reset();
      this.sideStrategy.reset();
      return {
        repCompleted: false,
        phaseLabel: 'pause',
        armingState: arming.state,
        failReason: 'pose lost',
        posePresent: false,
      };
    }
    return {
      repCompleted: false,
      phaseLabel: this.phase,
      armingState: arming.state,
      failReason: arming.armed ? 'pose lost' : arming.message,
      posePresent: false,
    };
  }

  /** Read-only accessor for tests and the UI. */
  public getArmingState(): PushupArmingState {
    return this.armingGate.getState();
  }

  private resetViewStrategies(): void {
    this.frontStrategy.reset();
    this.sideStrategy.reset();
    this.postureHold.reset();
  }

  private pickStrategy(view: PushupViewKind): PushupRepStrategy {
    return view === 'front' ? this.frontStrategy : this.sideStrategy;
  }
}

/** Re-export so callers do not need to reach into `./strategies`. */
export type { PushupViewKind };

/**
 * Carry the optional fields from a strategy result onto the public
 * {@link RepObservation}. Done through an explicit helper because the
 * TypeScript config is `exactOptionalPropertyTypes: true`, so adding
 * `signalValue: undefined` to an observation would fail the
 * `signalValue?: number` typing on {@link RepObservation}.
 */
function withOptional(base: RepObservation, result: PushupRepStrategyResult): RepObservation {
  let observation: RepObservation = base;
  if (result.signalValue !== undefined) {
    observation = { ...observation, signalValue: result.signalValue };
  }
  if (result.failReason !== undefined) {
    observation = { ...observation, failReason: result.failReason };
  }
  return observation;
}
