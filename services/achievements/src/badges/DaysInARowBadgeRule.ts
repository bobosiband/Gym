import type { UserSnapshot } from '../achievements/UserSnapshot.js';
import type { BadgeMetadata, BadgeRule } from './BadgeRule.js';

/**
 * Generic badge rule for "N days in a row". Walks the snapshot's
 * ordered `activeDays` window and fires once the longest observed
 * run equals or exceeds the configured threshold.
 *
 * Streak lengthening from freezes (a progress-service concern) does
 * NOT retroactively earn this badge: the user must actually train
 * on N consecutive days inside the snapshot's bounded window.
 *
 * The achievements service keeps 60 days of active-day history; any
 * threshold above that value cannot be satisfied for a user who has
 * never trained more than 60 days ago. The runtime guard in
 * {@link validateThreshold} rejects an impossible threshold at
 * construction time so a misconfigured catalogue fails at startup
 * rather than silently never unlocking.
 */
export class DaysInARowBadgeRule implements BadgeRule {
  public static readonly ACTIVE_DAYS_WINDOW = 60;

  public readonly metadata: BadgeMetadata;

  public constructor(
    public readonly threshold: number,
    metadata: BadgeMetadata
  ) {
    DaysInARowBadgeRule.validateThreshold(threshold, metadata.badgeId);
    this.metadata = metadata;
  }

  public shouldUnlock(snapshot: UserSnapshot): boolean {
    const days = snapshot.activeDays;
    if (days.length < this.threshold) {
      return false;
    }
    let run = 1;
    for (let i = 1; i < days.length; i += 1) {
      const previous = days[i - 1];
      const current = days[i];
      if (previous === undefined || current === undefined) {
        run = 1;
        continue;
      }
      if (DaysInARowBadgeRule.isNextDay(previous, current)) {
        run += 1;
        if (run >= this.threshold) {
          return true;
        }
      } else {
        run = 1;
      }
    }
    return false;
  }

  private static validateThreshold(threshold: number, badgeId: string): void {
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new Error(
        `DaysInARowBadgeRule: threshold must be a positive integer, got ${threshold} (badge ${badgeId})`
      );
    }
    if (threshold > DaysInARowBadgeRule.ACTIVE_DAYS_WINDOW) {
      throw new Error(
        `DaysInARowBadgeRule: threshold ${threshold} exceeds the ${DaysInARowBadgeRule.ACTIVE_DAYS_WINDOW}-day history window (badge ${badgeId}); a longer run would never unlock`
      );
    }
  }

  /**
   * True when `b` is exactly one calendar day after `a`. Operates on
   * ISO `YYYY-MM-DD` strings; UTC arithmetic is fine because the
   * snapshot stores local dates already resolved by the producer.
   */
  private static isNextDay(a: string, b: string): boolean {
    const aMs = Date.parse(`${a}T00:00:00Z`);
    const bMs = Date.parse(`${b}T00:00:00Z`);
    if (Number.isNaN(aMs) || Number.isNaN(bMs)) {
      return false;
    }
    return bMs - aMs === 24 * 60 * 60 * 1000;
  }
}
