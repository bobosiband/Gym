import type { UserSnapshot } from '../achievements/UserSnapshot.js';
import type { BadgeMetadata, BadgeRule } from './BadgeRule.js';

/**
 * Generic badge rule that fires once the user's highest observed
 * progress level reaches the configured threshold. The snapshot
 * stores the largest `newLevel` seen in any `progress.level_up.v1`
 * event.
 */
export class LevelReachedBadgeRule implements BadgeRule {
  public readonly metadata: BadgeMetadata;

  public constructor(
    public readonly threshold: number,
    metadata: BadgeMetadata
  ) {
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new Error(
        `LevelReachedBadgeRule: threshold must be a positive integer, got ${threshold}`
      );
    }
    this.metadata = metadata;
  }

  public shouldUnlock(snapshot: UserSnapshot): boolean {
    return snapshot.highestLevel >= this.threshold;
  }
}
