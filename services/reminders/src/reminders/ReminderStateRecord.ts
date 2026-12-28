import type { RemindersApi } from '@gym/contracts';

/**
 * Persisted shape of a single user's reminder state. One row per
 * user in the main reminders table, pk = `USER#<userId>`, sk =
 * `STATE`. The nextDueAtMs attribute is projected into a GSI so the
 * 15-minute tick can query users due in the window without scanning
 * the table.
 */
export interface ReminderStateRecord {
  readonly userId: string;
  readonly timeZone: string;
  readonly settings: RemindersApi.RemindersSettings;
  readonly email: string | null;
  readonly nextDueAtMs: number;
  readonly lastCountedLocalDate: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

/**
 * Persisted shape of a per-slot claim. One row per (user, local
 * date, slot). pk = `USER#<userId>`, sk =
 * `CLAIM#<localDate>#<slot>`. Written with a conditional
 * attribute_not_exists so two concurrent schedulers cannot both
 * send the same slot.
 */
export interface SlotClaimRecord {
  readonly userId: string;
  readonly localDate: string;
  readonly slot: RemindersApi.ReminderSlot;
  readonly status: 'sent' | 'sending' | 'failed';
  readonly expiresAt: number;
}

/**
 * Persisted shape of the daily email counter. One row per UTC date.
 * pk = `CAP#<utcDate>`. Incremented atomically.
 */
export interface DailyCapRecord {
  readonly utcDate: string;
  readonly count: number;
  readonly expiresAt: number;
}
