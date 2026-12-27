import type { PoseLandmarks } from './PoseLandmark.js';
import type { RepDetector, RepObservation } from './RepDetector.js';

/**
 * Generic rep counter driven by a pluggable {@link RepDetector}.
 *
 * The counter is deliberately exercise-agnostic. It owns the running
 * total and the most recent observation; the detector owns the
 * motion-specific state machine. This split means swapping a push-up
 * for a squat is a change of detector, never of counting code.
 */
export class RepCounter {
  private count: number = 0;
  private lastObservation: RepObservation | null = null;

  public constructor(private readonly detector: RepDetector) {}

  /** Number of completed reps so far. */
  public getCount(): number {
    return this.count;
  }

  /** Most recent observation, or `null` before any frame is seen. */
  public getLastObservation(): RepObservation | null {
    return this.lastObservation;
  }

  /**
   * Reset the counter and its detector. Threshold or configuration
   * held by the detector survives; only the motion state resets.
   */
  public reset(): void {
    this.count = 0;
    this.lastObservation = null;
    this.detector.reset();
  }

  /**
   * Feed a frame of landmarks. Returns `true` if a new rep was
   * completed on this frame, `false` otherwise.
   */
  public processFrame(landmarks: PoseLandmarks): boolean {
    const observation = this.detector.processFrame(landmarks);
    this.lastObservation = observation;
    if (observation.repCompleted) {
      this.count += 1;
      return true;
    }
    return false;
  }

  /**
   * Called when the underlying pose source failed to find a pose this
   * frame. Detectors that implement {@link RepDetector.onPoseLost} get
   * a chance to react; detectors that do not implement it have the
   * last observation carried forward with `posePresent: false` so the
   * UI can hide the skeleton overlay.
   *
   * Always returns `false`: a lost pose can never complete a rep.
   */
  public processPoseLost(nowMs: number): boolean {
    if (typeof this.detector.onPoseLost === 'function') {
      const observation = this.detector.onPoseLost(nowMs);
      this.lastObservation = observation;
      if (observation.repCompleted) {
        this.count += 1;
        return true;
      }
      return false;
    }
    const last = this.lastObservation;
    if (last !== null) {
      this.lastObservation = { ...last, posePresent: false };
    }
    return false;
  }
}
