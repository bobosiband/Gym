import type { SchoolWorkContribution, WorkoutKindStrategy } from './WorkoutKindStrategy.js';

/**
 * Translates a `workout.logged.v1` of `kind: "set"` into one gym
 * set. The event's `reps` field is the reps inside the set, not a
 * set count; one event is one set.
 */
export class GymSetStrategy implements WorkoutKindStrategy {
  public readonly kind = 'set';

  public translate(): SchoolWorkContribution {
    return { pushups: 0, sets: 1 };
  }
}
