import type { Grade } from '../catalogue/QuestLineCatalogue.js';

/**
 * Pure helper for the "did the user finish today's work" question.
 *
 * Push-ups and gym sets are interchangeable: half the push-ups
 * plus half the sets still counts as a finished day. The exact
 * rule is `2 * pushups * dailySets + 2 * sets * dailyPushups >=
 * 2 * dailyPushups * dailySets`, which is the integer-arithmetic
 * version of `pushups/dailyPushups + sets/dailySets >= 1`.
 *
 * Grades where one of the daily figures is zero (future
 * single-exercise grades) collapse cleanly: the zero side does not
 * contribute to the right-hand side.
 */
export class DayRule {
  private constructor() {
    // utility class; never instantiated
  }

  /**
   * `true` when the day's progress is at or over the target.
   */
  public static isFinished(
    progress: { readonly pushups: number; readonly sets: number },
    grade: Pick<Grade, 'dailyPushups' | 'dailySets'>
  ): boolean {
    const need = grade.dailyPushups * grade.dailySets * 2;
    if (need <= 0) {
      // Degenerate grade with neither pushups nor sets required.
      // Catalogue validation already forbids this but be defensive.
      return true;
    }
    const have =
      Math.max(0, progress.pushups) * grade.dailySets +
      Math.max(0, progress.sets) * grade.dailyPushups;
    return have * 2 >= need;
  }
}
