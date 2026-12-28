import type { UserSnapshot } from '../achievements/UserSnapshot.js';
import type { BadgeMetadata, BadgeRule } from './BadgeRule.js';

/**
 * Generic badge rule that fires once the user's lifetime rep total
 * reaches the configured threshold. Every total-reps badge is a
 * single row in the catalogue (threshold, id, name, description);
 * adding a new one is an extra line, not a new class.
 */
export class TotalRepsBadgeRule implements BadgeRule {
  public readonly metadata: BadgeMetadata;

  public constructor(
    public readonly threshold: number,
    metadata: BadgeMetadata
  ) {
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new Error(`TotalRepsBadgeRule: threshold must be a positive integer, got ${threshold}`);
    }
    this.metadata = metadata;
  }

  public shouldUnlock(snapshot: UserSnapshot): boolean {
    return snapshot.totalReps >= this.threshold;
  }
}
