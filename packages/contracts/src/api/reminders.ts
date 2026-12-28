import { z } from 'zod';

/**
 * Reminders API contract (v1).
 *
 * HTTP shape for `services/reminders`. Any change to the schemas in
 * this file is a breaking change and requires owner approval. Bump
 * the version in the filename (for example `reminders.v2.ts`) for a
 * breaking schema change. See `docs/events.md` for the full
 * versioning rule.
 */

export const remindersApiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'METHOD_NOT_ALLOWED',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL',
]);

export const remindersApiErrorSchema = z
  .object({
    code: remindersApiErrorCodeSchema,
    message: z.string().min(1).max(500),
  })
  .strict();

export type RemindersApiError = z.infer<typeof remindersApiErrorSchema>;

/**
 * Named reminder slot. Times are in the user's local zone:
 *
 *  - `morning`: 08:00 local, "Here is today's target".
 *  - `midday`: 12:00 local, "Here is what is left".
 *  - `lastCall`: 22:00 local, "Two hours until the day ends".
 *
 * The slot is an enum rather than a bare time so copy, subject lines
 * and the countdown GIF can key off the slot name. Adding a fourth
 * slot is a breaking change because clients persist their preferences
 * against these exact names; bump the schema version if that ever
 * happens.
 */
export const reminderSlotSchema = z.enum(['morning', 'midday', 'lastCall']);
export type ReminderSlot = z.infer<typeof reminderSlotSchema>;

/**
 * User-facing reminder preferences. `enabled` is the master switch;
 * each slot has its own on/off boolean. Turning the master off hides
 * every slot without destroying the per-slot settings.
 */
export const remindersSettingsSchema = z
  .object({
    enabled: z.boolean(),
    morning: z.boolean(),
    midday: z.boolean(),
    lastCall: z.boolean(),
  })
  .strict();
export type RemindersSettings = z.infer<typeof remindersSettingsSchema>;

/**
 * Response body for `GET /reminders/settings`.
 *
 * When the user has never set their preferences the service returns
 * the project default: master `enabled: false`, all three slots on.
 * This way turning the master on later immediately produces the
 * three-a-day cadence the design asks for.
 */
export const getRemindersSettingsResponseSchema = z
  .object({ settings: remindersSettingsSchema })
  .strict();
export type GetRemindersSettingsResponse = z.infer<typeof getRemindersSettingsResponseSchema>;

/**
 * Request body for `PUT /reminders/settings`.
 */
export const putRemindersSettingsRequestSchema = remindersSettingsSchema;
export type PutRemindersSettingsRequest = z.infer<typeof putRemindersSettingsRequestSchema>;

/**
 * Response body for `PUT /reminders/settings`.
 */
export const putRemindersSettingsResponseSchema = getRemindersSettingsResponseSchema;
export type PutRemindersSettingsResponse = z.infer<typeof putRemindersSettingsResponseSchema>;

/**
 * Query parameters for `GET /reminders/unsubscribe` and
 * `POST /reminders/unsubscribe`. The token is HMAC-signed so the
 * recipient needs no login. Mail scanners open links, so the GET
 * returns a confirm page without changing state; the POST (invoked
 * by the confirm button and by RFC 8058 `List-Unsubscribe-Post`)
 * is what actually turns reminders off.
 */
export const unsubscribeQuerySchema = z
  .object({
    token: z.string().min(1).max(512),
  })
  .strict();
export type UnsubscribeQuery = z.infer<typeof unsubscribeQuerySchema>;

/**
 * Response body for `POST /reminders/unsubscribe`.
 */
export const unsubscribeResponseSchema = z
  .object({
    unsubscribed: z.literal(true),
  })
  .strict();
export type UnsubscribeResponse = z.infer<typeof unsubscribeResponseSchema>;
