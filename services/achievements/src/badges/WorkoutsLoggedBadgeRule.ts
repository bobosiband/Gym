import type { UserSnapshot } from '../achievements/UserSnapshot.js';
import type { BadgeMetadata, BadgeRule } from './BadgeRule.js';

/**
 * Generic badge rule that fires once the user has logged a given
 * number of workouts. Each incoming `workout.logged.v1` bumps the
 * counter by one, so this rule is used for "first rep down", "ten
 * workouts", "fifty workouts" and so on.
 */
export class WorkoutsLoggedBadgeRule implements BadgeRule {
  public readonly metadata: BadgeMetadata;

  public constructor(
    public readonly threshold: number,
    metadata: BadgeMetadata
  ) {
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new Error(
        `WorkoutsLoggedBadgeRule: threshold must be a positive integer, got ${threshold}`
      );
    }
    this.metadata = metadata;
  }

  public shouldUnlock(snapshot: UserSnapshot): boolean {
    return snapshot.totalWorkouts >= this.threshold;
  }
}
