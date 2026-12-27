import type { PoseLandmarks, RepObservation } from '@gym/pose';

/**
 * Single frame captured by the debug recorder. Mirrors the shape of
 * the pose fixtures committed under `packages/exercise-pushup/test/fixtures/`
 * so a downloaded session can be replayed against the detector with
 * only trivial reshaping (or none at all, if the owner adds a short
 * reshape in `VideoFixture.test.ts`).
 */
export interface DebugSessionFrame {
  readonly timestampMs: number;
  readonly posePresent: boolean;
  readonly landmarks: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly visibility: number;
  }> | null;
  readonly observation: RepObservation | null;
}

/** Payload of the downloaded JSON file. */
export interface DebugSessionPayload {
  readonly schemaVersion: 1;
  readonly recordedAt: string;
  readonly userAgent: string;
  readonly videoWidth: number | null;
  readonly videoHeight: number | null;
  readonly model: string;
  readonly frames: ReadonlyArray<DebugSessionFrame>;
}

/**
 * Rolling, bounded-size recorder for a debug mode session. Stores
 * landmarks and the detector observation per frame in memory so the
 * owner can download them as JSON. Nothing is ever uploaded. Camera
 * pixels are not stored; only the already-anonymised landmark stream.
 *
 * `maxFrames` caps memory: at 30 fps a one-minute set is 1800 frames,
 * about 4 MB of JSON. Default 3600 (~2 minutes) gives headroom
 * without risking page-crash memory on a mobile browser.
 */
export class DebugSessionRecorder {
  private static readonly DEFAULT_MAX_FRAMES = 3600;
  private readonly maxFrames: number;
  private readonly frames: DebugSessionFrame[] = [];
  private videoWidth: number | null = null;
  private videoHeight: number | null = null;
  private model: string = 'unknown';

  public constructor(maxFrames: number = DebugSessionRecorder.DEFAULT_MAX_FRAMES) {
    this.maxFrames = Math.max(1, Math.floor(maxFrames));
  }

  /** Reset to an empty session. */
  public clear(): void {
    this.frames.length = 0;
    this.videoWidth = null;
    this.videoHeight = null;
  }

  /**
   * Record the active video resolution and the MediaPipe model the
   * pose source is using. Both end up in the exported payload so the
   * owner can tell which recording used which model without opening
   * the JSON.
   */
  public captureSourceInfo(video: HTMLVideoElement | null, model: string): void {
    this.model = model;
    if (video !== null) {
      this.videoWidth = video.videoWidth || video.clientWidth || null;
      this.videoHeight = video.videoHeight || video.clientHeight || null;
    }
  }

  /** Record one landmark frame plus the detector observation. */
  public recordFrame(
    timestampMs: number,
    landmarks: PoseLandmarks,
    observation: RepObservation | null
  ): void {
    this.push({
      timestampMs,
      posePresent: true,
      landmarks: landmarks.map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z ?? 0,
        visibility: lm.visibility ?? 0,
      })),
      observation,
    });
  }

  /** Record a "no pose" frame so pose-loss gaps are visible in the export. */
  public recordPoseLost(timestampMs: number, observation: RepObservation | null): void {
    this.push({ timestampMs, posePresent: false, landmarks: null, observation });
  }

  /** Current frame count, exposed so the UI can show buffer depth. */
  public size(): number {
    return this.frames.length;
  }

  /**
   * Snapshot the buffer as a downloadable payload. Caller is
   * responsible for turning it into a Blob and triggering the download.
   */
  public snapshot(): DebugSessionPayload {
    return {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      userAgent:
        typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
          ? navigator.userAgent
          : 'unknown',
      videoWidth: this.videoWidth,
      videoHeight: this.videoHeight,
      model: this.model,
      frames: [...this.frames],
    };
  }

  private push(frame: DebugSessionFrame): void {
    this.frames.push(frame);
    while (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
  }
}
