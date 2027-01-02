import { z } from 'zod';

/**
 * `quest.week_completed.v1` event schema.
 *
 * Emitted by `services/quests` when a user finishes enough days in
 * their current 7-day window to pass the week. The event is
 * idempotent on `eventId`; a second event for the same week is a
 * bug and consumers must reject it. `freezesGranted` is the number
 * of freezes the quest service wants the progress service to grant;
 * the progress service applies its own cap.
 */
export const QUEST_WEEK_COMPLETED_V1_DETAIL_TYPE = 'quest.week_completed.v1';

export const questWeekCompletedV1Schema = z
  .object({
    eventId: z.string().min(1).max(128),
    userId: z.string().min(1).max(128),
    questLineId: z.string().min(1).max(64),
    stageId: z.string().min(1).max(64),
    gradeId: z.string().min(1).max(64),
    weekStartLocalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    freezesGranted: z.number().int().min(0).max(4),
    occurredAt: z.string().datetime({ offset: false }),
  })
  .strict();

export type QuestWeekCompletedV1 = z.infer<typeof questWeekCompletedV1Schema>;
