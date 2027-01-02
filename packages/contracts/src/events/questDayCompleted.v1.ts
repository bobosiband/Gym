import { z } from 'zod';

/**
 * `quest.day_completed.v1` event schema.
 *
 * Emitted by `services/quests` the first time a user finishes their
 * current grade's daily work on a given local date. The event is
 * idempotent on `eventId`; a second event for the same user and
 * local date is a bug and consumers must reject it.
 *
 * The three id fields (`questLineId`, `stageId`, `gradeId`) are
 * plain strings so new quest lines, stages and grades ship as data
 * with no contract change. The consumer must treat an unknown id
 * as "a quest line I do not know yet" rather than an error.
 */
export const QUEST_DAY_COMPLETED_V1_DETAIL_TYPE = 'quest.day_completed.v1';

export const questDayCompletedV1Schema = z
  .object({
    eventId: z.string().min(1).max(128),
    userId: z.string().min(1).max(128),
    questLineId: z.string().min(1).max(64),
    stageId: z.string().min(1).max(64),
    gradeId: z.string().min(1).max(64),
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    bonusGains: z.number().int().min(0).max(1_000),
    occurredAt: z.string().datetime({ offset: false }),
  })
  .strict();

export type QuestDayCompletedV1 = z.infer<typeof questDayCompletedV1Schema>;
