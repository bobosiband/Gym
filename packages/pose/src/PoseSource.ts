import type { PoseLandmarks } from './PoseLandmark.js';

/**
 * Callback invoked for each pose frame produced by a source.
 */
export type PoseFrameListener = (landmarks: PoseLandmarks) => void;

/**
 * Callback invoked for each frame the source processed where no pose
 * was detected. The timestamp is the same clock the source uses for
 * frame delivery (for example `performance.now()` in the browser) so
 * downstream detectors can measure the gap.
 */
export type PoseLostListener = (nowMs: number) => void;

/**
 * Minimal interface implemented by MediaPipe-backed and in-memory
 * pose sources. The rep-counter UI does not know which source it is
 * talking to; tests drive it with a hand-scripted source and the
 * production browser stack plugs in a `MediaPipePoseSource` without
 * any UI changes.
 */
export interface PoseSource {
  /**
   * Begin producing frames. Subsequent calls while already running
   * are a no-op. May throw if the underlying device (camera) cannot
   * be acquired; the widget maps the throw to a visible error.
   *
   * @param listener Called with the landmarks of every frame that
   *   contained a pose.
   * @param lostListener Optional. Called with a timestamp for every
   *   frame that was processed but contained no pose. Push-up
   *   consumers use this to tear down arming on sustained pose loss
   *   and to hide the skeleton overlay. Consumers that only need
   *   positive frames may omit it.
   */
  start(listener: PoseFrameListener, lostListener?: PoseLostListener): Promise<void>;

  /**
   * Stop producing frames and release any held resources. Idempotent.
   */
  stop(): Promise<void>;
}
