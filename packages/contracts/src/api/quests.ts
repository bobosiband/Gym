import { z } from 'zod';

/**
 * Quests API contract (v1). HTTP shape for `services/quests`.
 *
 * Every id is a plain string: a quest line, a stage and a grade are
 * data, not a fixed enum. The client renders whatever ids the API
 * returns and must never assume a specific set.
 */

export const questsApiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'METHOD_NOT_ALLOWED',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL',
]);

export const questsApiErrorSchema = z
  .object({
    code: questsApiErrorCodeSchema,
    message: z.string().min(1).max(500),
  })
  .strict();

export type QuestsApiError = z.infer<typeof questsApiErrorSchema>;

/**
 * One grade inside a stage. The `dailyPushups` and `dailySets`
 * values are the per-day target the user must meet (push-ups and
 * gym sets can be mixed per the service's half-and-half rule).
 */
export const gradeSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(128),
    dailyPushups: z.number().int().min(0).max(1_000),
    dailySets: z.number().int().min(0).max(100),
  })
  .strict();
export type Grade = z.infer<typeof gradeSchema>;

/**
 * One stage inside a quest line. `graduation` is `true` when
 * finishing the stage is the celebration moment (today the
 * bachelor's degree). `nextStageIds` lists the stages the user may
 * move into after finishing this one; zero entries means "end of
 * the line", one entry means the user auto-progresses, two or more
 * entries means the user picks their next stage.
 */
export const stageSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(128),
    daysPerWeek: z.number().int().min(1).max(7),
    dailyBonusGains: z.number().int().min(0).max(1_000),
    badgeId: z.string().min(1).max(64),
    graduation: z.boolean(),
    nextStageIds: z.array(z.string().min(1).max(64)).max(16),
    grades: z.array(gradeSchema).min(1).max(32),
  })
  .strict();
export type Stage = z.infer<typeof stageSchema>;

/**
 * A quest line.
 */
export const questLineSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(128),
    stages: z.array(stageSchema).min(1).max(32),
  })
  .strict();
export type QuestLine = z.infer<typeof questLineSchema>;

/**
 * `GET /quests/lines` response.
 */
export const getQuestLinesResponseSchema = z.object({ lines: z.array(questLineSchema) }).strict();
export type GetQuestLinesResponse = z.infer<typeof getQuestLinesResponseSchema>;

/**
 * High-level status the user is in.
 *
 *  - `notStarted`: the user has never picked a grade.
 *  - `active`: a grade is picked and the current week has room for
 *    more finished days.
 *  - `waitingForNextWeek`: the user finished the week early and the
 *    7-day window has not elapsed.
 *  - `choosingNextStage`: the user finished a stage with multiple
 *    next stages and must pick one.
 *  - `finishedLine`: the user finished the last grade of the last
 *    stage of the line.
 */
export const questStatusSchema = z.enum([
  'notStarted',
  'active',
  'waitingForNextWeek',
  'choosingNextStage',
  'finishedLine',
]);
export type QuestStatus = z.infer<typeof questStatusSchema>;

/**
 * Snapshot of the user's current position returned by
 * `GET /quests/me`.
 */
export const questMeSchema = z
  .object({
    userId: z.string().min(1).max(128),
    timeZone: z.string().min(1).max(64),
    status: questStatusSchema,
    questLineId: z.string().min(1).max(64).nullable(),
    stageId: z.string().min(1).max(64).nullable(),
    gradeId: z.string().min(1).max(64).nullable(),
    goodWeeksInARow: z.number().int().min(0),
    daysThisWeek: z.number().int().min(0),
    daysNeeded: z.number().int().min(0),
    weekEndsLocalDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    lastWeekPassed: z.boolean(),
    pushupsToday: z.number().int().min(0),
    setsToday: z.number().int().min(0),
    dailyPushups: z.number().int().min(0),
    dailySets: z.number().int().min(0),
    stagesCompleted: z.array(
      z
        .object({
          questLineId: z.string().min(1).max(64),
          stageId: z.string().min(1).max(64),
          completedAt: z.string().datetime({ offset: false }),
        })
        .strict()
    ),
    nextStageChoices: z.array(z.string().min(1).max(64)),
  })
  .strict();
export type QuestMe = z.infer<typeof questMeSchema>;

/**
 * `GET /quests/me` response.
 */
export const getQuestMeResponseSchema = z.object({ me: questMeSchema }).strict();
export type GetQuestMeResponse = z.infer<typeof getQuestMeResponseSchema>;

/**
 * Request body for `PUT /quests/me/position`. The three ids must
 * refer to a line, stage and grade that actually exist in the
 * catalogue.
 */
export const putPositionRequestSchema = z
  .object({
    questLineId: z.string().min(1).max(64),
    stageId: z.string().min(1).max(64),
    gradeId: z.string().min(1).max(64),
  })
  .strict();
export type PutPositionRequest = z.infer<typeof putPositionRequestSchema>;

/**
 * `PUT /quests/me/position` response. Returns the new quest-me
 * snapshot so the client does not have to fetch it in a second
 * round trip.
 */
export const putPositionResponseSchema = getQuestMeResponseSchema;
export type PutPositionResponse = z.infer<typeof putPositionResponseSchema>;

/**
 * Immutable record of a stage a user has finished.
 *
 * Written once when `quest.stage_completed.v1` fires and read back
 * via `GET /quests/me/report-cards`. The card captures the stage
 * title, graduation flag, grades finished and the ISO timestamp so
 * a renamed or retuned catalogue does not change what the user has
 * already earned.
 */
export const reportCardSchema = z
  .object({
    questLineId: z.string().min(1).max(64),
    stageId: z.string().min(1).max(64),
    stageTitle: z.string().min(1).max(128),
    graduation: z.boolean(),
    gradesCompleted: z.array(z.string().min(1).max(64)),
    completedAt: z.string().datetime({ offset: false }),
  })
  .strict();
export type ReportCard = z.infer<typeof reportCardSchema>;

export const listReportCardsResponseSchema = z
  .object({ reportCards: z.array(reportCardSchema) })
  .strict();
export type ListReportCardsResponse = z.infer<typeof listReportCardsResponseSchema>;
