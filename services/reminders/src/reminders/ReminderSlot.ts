import type { RemindersApi } from '@gym/contracts';

/**
 * Named reminder slots. Order matters: the scheduler walks them in
 * this order when picking the next due time.
 */
export const REMINDER_SLOTS: readonly RemindersApi.ReminderSlot[] = [
  'morning',
  'midday',
  'lastCall',
];

/**
 * Local time-of-day each slot fires at, in the user's own zone.
 */
export const SLOT_LOCAL_HOUR: Record<RemindersApi.ReminderSlot, number> = {
  morning: 8,
  midday: 12,
  lastCall: 22,
};

/**
 * Maximum delay, in minutes, after the slot's scheduled local time
 * before the scheduler gives up on this slot for the day and moves
 * on. The design calls for "skip a slot that is more than 45 minutes
 * late". Applied uniformly to every slot.
 */
export const SLOT_LATE_SKIP_MINUTES = 45;
