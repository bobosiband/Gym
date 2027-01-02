/**
 * Day inside the current week. Records the local date the day was
 * finished, how many push-ups and sets have been logged today and
 * whether the day finished the daily work. The bonus-paid flag is
 * set exactly once the first time the day finished.
 */
export interface DayProgressRecord {
  readonly localDate: string;
  readonly pushups: number;
  readonly sets: number;
  readonly finished: boolean;
  readonly bonusPaid: boolean;
}

/**
 * Per-user quest state for one line. One user can have many lines
 * saved; only one is active at a time, pointed at by
 * `activeQuestLineId` on the user header record.
 */
export interface QuestLineStateRecord {
  readonly userId: string;
  readonly questLineId: string;
  readonly stageId: string;
  readonly gradeId: string;
  /**
   * Local date the current 7-day window started on. The next week
   * starts when that window elapses, even if the user passed
   * early, so nobody can rush the count.
   */
  readonly weekStartLocalDate: string;
  readonly daysThisWeek: readonly DayProgressRecord[];
  readonly goodWeeksInARow: number;
  /** `true` when the previous week was passed. */
  readonly lastWeekPassed: boolean;
  /**
   * Compound ids of every stage this user has finished in this
   * quest line. Append-only and deduped; a jump straight into a
   * later stage does not retroactively mark earlier stages done.
   */
  readonly stagesCompleted: readonly string[];
  /**
   * `true` if the user has finished the last grade of the last
   * stage of the line and is waiting for a new stage to be added.
   * Set from the data every read: it is never persisted as a
   * permanent state, so adding a master's degree later lets the
   * graduated user carry on.
   */
  readonly finishedLineAt: string | null;
  readonly updatedAt: string;
  readonly version: number;
}

/**
 * One immutable report card for a stage the user has finished.
 *
 * Written exactly once at the moment the stage flipped to done; a
 * replayed event leaves the stored card unchanged because the key
 * is the `(userId, questLineId, stageId)` triple.
 */
export interface ReportCardRecord {
  readonly userId: string;
  readonly questLineId: string;
  readonly stageId: string;
  readonly stageTitle: string;
  readonly graduation: boolean;
  readonly gradesCompleted: readonly string[];
  readonly completedAt: string;
}

/**
 * User header, one row per user, tracking which quest line is
 * active and the last known IANA zone from the progress service.
 */
export interface QuestUserHeaderRecord {
  readonly userId: string;
  readonly activeQuestLineId: string | null;
  readonly lastKnownTimeZone: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}
