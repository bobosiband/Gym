import type { UserSnapshot } from '../achievements/UserSnapshot.js';
import type { BadgeMetadata, BadgeRule } from './BadgeRule.js';

/**
 * Generic badge rule for "finished this quest stage". A row in the
 * badge catalogue picks the `(questLineId, stageId)` pair this rule
 * matches on, so every stage of every quest line shares the same
 * class: adding a degree later is one new row, not a new class.
 *
 * The rule looks for the compound id `{questLineId}:{stageId}` in
 * the user snapshot's `completedStages` list. A user who jumps
 * directly into a later stage does NOT earn an earlier stage's
 * badge: they only receive the badge for a stage they actually
 * finish.
 */
export class StageCompletedBadgeRule implements BadgeRule {
  public readonly metadata: BadgeMetadata;
  private readonly key: string;

  public constructor(
    public readonly questLineId: string,
    public readonly stageId: string,
    metadata: BadgeMetadata
  ) {
    if (questLineId.length === 0) {
      throw new Error('StageCompletedBadgeRule: questLineId must not be empty');
    }
    if (stageId.length === 0) {
      throw new Error('StageCompletedBadgeRule: stageId must not be empty');
    }
    this.metadata = metadata;
    this.key = `${questLineId}:${stageId}`;
  }

  public shouldUnlock(snapshot: UserSnapshot): boolean {
    return snapshot.completedStages.includes(this.key);
  }
}
