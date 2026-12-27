/**
 * Rolling frame-rate and pose-loss meter used by debug mode.
 *
 * Keeps the last `windowMs` of frame timestamps (both pose and no-pose
 * frames). Reports the observed sampling rate in frames-per-second and
 * the fraction of frames inside the window that reported no pose.
 */
export class FrameRateMeter {
  private static readonly DEFAULT_WINDOW_MS = 1000;
  private readonly windowMs: number;
  private readonly samples: Array<{ readonly ms: number; readonly posePresent: boolean }> = [];

  public constructor(windowMs: number = FrameRateMeter.DEFAULT_WINDOW_MS) {
    this.windowMs = Math.max(100, Math.floor(windowMs));
  }

  public clear(): void {
    this.samples.length = 0;
  }

  public observe(ms: number, posePresent: boolean): void {
    this.samples.push({ ms, posePresent });
    const cutoff = ms - this.windowMs;
    while (this.samples.length > 0 && (this.samples[0] as { ms: number }).ms < cutoff) {
      this.samples.shift();
    }
  }

  /** Frames per second averaged over the window. */
  public getFps(): number {
    if (this.samples.length < 2) {
      return 0;
    }
    const first = this.samples[0]!;
    const last = this.samples[this.samples.length - 1]!;
    const spanMs = last.ms - first.ms;
    if (spanMs <= 0) {
      return 0;
    }
    return ((this.samples.length - 1) * 1000) / spanMs;
  }

  /** Fraction (0..1) of frames in the window that had no pose. */
  public getNoPoseShare(): number {
    if (this.samples.length === 0) {
      return 0;
    }
    let misses = 0;
    for (const sample of this.samples) {
      if (!sample.posePresent) {
        misses += 1;
      }
    }
    return misses / this.samples.length;
  }
}
