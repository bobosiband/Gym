import { z } from 'zod';

/**
 * `quest.stage_completed.v1` event schema.
 *
 * Emitted by `services/quests` when a user finishes the last grade
 * of a stage. `graduation` is `true` only when the stage is the end
 * of the line's primary path (today the bachelor's degree); a stage
 * with further stages after it reports `false`.
 */
export const QUEST_STAGE_COMPLETED_V1_DETAIL_TYPE = 'quest.stage_completed.v1';

export const questStageCompletedV1Schema = z
  .object({
    eventId: z.string().min(1).max(128),
    userId: z.string().min(1).max(128),
    questLineId: z.string().min(1).max(64),
    stageId: z.string().min(1).max(64),
    graduation: z.boolean(),
    occurredAt: z.string().datetime({ offset: false }),
  })
  .strict();

export type QuestStageCompletedV1 = z.infer<typeof questStageCompletedV1Schema>;
