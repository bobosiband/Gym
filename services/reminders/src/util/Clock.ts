/**
 * Abstraction over `Date.now()` so tests get a deterministic clock.
 * Production uses {@link SystemClock}.
 */
export interface Clock {
  nowMs(): number;
  nowIso(): string;
}

export class SystemClock implements Clock {
  public nowMs(): number {
    return Date.now();
  }

  public nowIso(): string {
    return new Date().toISOString();
  }
}
