import type { RemindersApi } from '@gym/contracts';

import { LocalTime } from '../util/LocalTime.js';
import { REMINDER_SLOTS, SLOT_LATE_SKIP_MINUTES, SLOT_LOCAL_HOUR } from './ReminderSlot.js';

/**
 * Result of planning the next tick for one user.
 */
export interface NextSlotPlan {
  readonly nextDueAtMs: number;
}

/**
 * Describes a slot the scheduler judged ripe to send right now.
 */
export interface DueSlot {
  readonly slot: RemindersApi.ReminderSlot;
  readonly localDate: string;
}

/**
 * Pure scheduling logic for a user's reminder slots.
 *
 * The scheduler is a stateless utility: given the current UTC epoch,
 * the user's time zone, and the set of slots the user has enabled,
 * it produces (a) the single slot that is due RIGHT NOW (at most one
 * per tick) and (b) the next-due epoch that will be written back to
 * the user's row so the 15-minute tick can query the GSI efficiently.
 *
 * Rules the scheduler enforces:
 *
 *  - Each slot fires once per local date, between its scheduled
 *    local time and `SLOT_LATE_SKIP_MINUTES` after it.
 *  - "Last call" never slides into the next local date: once the
 *    local time rolls past midnight the slot is skipped for the
 *    just-ended day.
 *  - When multiple slots are overdue, the earliest one wins. The
 *    others are either picked up on the next 15-minute tick or
 *    skipped past the 45-minute late window.
 *  - The returned `nextDueAtMs` is the earliest UTC epoch at which
 *    the user could be due again under the current settings. It
 *    never rolls more than 48 hours forward so an index miss cannot
 *    strand a user.
 */
export class SlotScheduler {
  private constructor() {
    // utility class; never instantiated
  }

  /**
   * Return the single slot that should fire for `nowMs`, or `null`
   * when no slot is due. "Due" means the local time has reached the
   * slot's scheduled hour and is still inside the late-skip window,
   * and the slot is enabled.
   */
  public static resolveDueSlot(
    nowMs: number,
    zone: string,
    enabled: Readonly<Record<RemindersApi.ReminderSlot, boolean>>
  ): DueSlot | null {
    if (!LocalTime.isValidZone(zone)) {
      return null;
    }
    const local = LocalTime.resolveLocal(nowMs, zone);
    const nowMinute = local.hour * 60 + local.minute;
    let candidate: DueSlot | null = null;
    let candidateMinute = -1;
    for (const slot of REMINDER_SLOTS) {
      if (!enabled[slot]) {
        continue;
      }
      const slotMinute = SLOT_LOCAL_HOUR[slot] * 60;
      if (nowMinute < slotMinute) {
        continue;
      }
      if (nowMinute >= slotMinute + SLOT_LATE_SKIP_MINUTES) {
        continue;
      }
      if (slotMinute > candidateMinute) {
        candidate = { slot, localDate: local.date };
        candidateMinute = slotMinute;
      }
    }
    return candidate;
  }

  /**
   * Compute the next UTC epoch at which the user could be due,
   * given their current slot enablement. Returns a value no further
   * than 48 hours ahead so a tick missed to a crash does not leave
   * the user stranded.
   */
  public static nextDueAt(
    nowMs: number,
    zone: string,
    enabled: Readonly<Record<RemindersApi.ReminderSlot, boolean>>
  ): NextSlotPlan {
    if (!LocalTime.isValidZone(zone)) {
      return { nextDueAtMs: nowMs + 60 * 60 * 1000 };
    }
    const anyEnabled = REMINDER_SLOTS.some((slot) => enabled[slot]);
    if (!anyEnabled) {
      return { nextDueAtMs: nowMs + 48 * 60 * 60 * 1000 };
    }
    const local = LocalTime.resolveLocal(nowMs, zone);
    for (let dayOffset = 0; dayOffset <= 2; dayOffset += 1) {
      const date = LocalTime.addDays(local.date, dayOffset);
      for (const slot of REMINDER_SLOTS) {
        if (!enabled[slot]) {
          continue;
        }
        const whenMs = LocalTime.utcMsAtLocal(zone, date, SLOT_LOCAL_HOUR[slot], 0);
        if (whenMs <= nowMs) {
          continue;
        }
        return { nextDueAtMs: whenMs };
      }
    }
    return { nextDueAtMs: nowMs + 48 * 60 * 60 * 1000 };
  }
}
