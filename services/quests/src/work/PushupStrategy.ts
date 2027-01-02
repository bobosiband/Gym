import type { SchoolWorkContribution, WorkoutKindStrategy } from './WorkoutKindStrategy.js';

/**
 * Translates a `workout.logged.v1` of `kind: "pushup"` into
 * `pushups = reps, sets = 0` toward the day's work.
 */
export class PushupStrategy implements WorkoutKindStrategy {
  public readonly kind = 'pushup';

  public translate(event: { readonly reps: number }): SchoolWorkContribution {
    return { pushups: Math.max(0, Math.floor(event.reps)), sets: 0 };
  }
}
