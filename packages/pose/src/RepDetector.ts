import type { PoseLandmarks } from './PoseLandmark.js';

/**
 * Observation returned by {@link RepDetector.processFrame}.
 *
 * `repCompleted` is `true` for exactly the frame on which a rep
 * finishes. `phaseLabel`, `signalValue`, `view` and `failReason` are
 * optional observability hooks for the UI (for example
 * "down | 92 degrees | view front") and never influence counting
 * logic. `view` is the camera-angle classification the detector most
 * recently settled on; `failReason` carries the short tag of the
 * specific check that rejected the current frame (for example
 * "wrists not below shoulders") so the UI can point the user at it.
 *
 * `armingState` surfaces the arming state machine so the UI can tell
 * the user whether the counter is actually ready (`armed`, `holding`,
 * `countdown`, `waitingForPosition`, `disarmed`). The detector does
 * not know what to render, only what state it is in; translating that
 * into a label is the UI's job.
 */
export interface RepObservation {
  readonly repCompleted: boolean;
  readonly phaseLabel?: string;
  readonly signalValue?: number;
  readonly view?: 'front' | 'side' | 'unknown';
  readonly failReason?: string;
  readonly armingState?: 'countdown' | 'waitingForPosition' | 'holding' | 'armed' | 'disarmed';
  readonly posePresent?: boolean;
}

/**
 * Pluggable strategy for turning a stream of pose frames into a rep
 * count. Each registered exercise supplies its own detector:
 *
 *  - Push-ups watch elbow angle crossings.
 *  - Squats watch hip-knee angle crossings.
 *  - Planks measure hold time rather than peaks.
 *
 * Detectors must be stateful (they track motion between frames) and
 * must support {@link reset} so a user can restart a session without
 * reconstructing the instance. The optional {@link onPoseLost} hook
 * lets detectors react to a "no pose this frame" signal from the pose
 * source: a push-up detector uses it to tear down arming on sustained
 * pose loss and to treat a short gap during a descent as a possible
 * bottom. Detectors without a need for it may omit the method.
 */
export interface RepDetector {
  processFrame(landmarks: PoseLandmarks): RepObservation;
  reset(): void;
  onPoseLost?(nowMs: number): RepObservation;
}
