import type { RemindersApi } from '@gym/contracts';

import type { ReminderStateRecord } from './ReminderStateRecord.js';

/**
 * Outcome of a slot-claim attempt. `acquired` means the current
 * caller owns the right to send; `alreadyClaimed` means another
 * concurrent run or an earlier retry got there first.
 */
export type SlotClaimOutcome = 'acquired' | 'alreadyClaimed';

/**
 * Outcome of incrementing the daily-cap counter.
 *  - `withinCap`: new count is strictly less than or equal to the
 *    cap and the caller may send.
 *  - `atCap`: the count equalled the cap (the caller still owns
 *    this reservation but every subsequent increment fails until
 *    the next UTC date).
 *  - `overCap`: the caller must not send; the increment was
 *    already rejected and nothing was reserved.
 */
export type DailyCapIncrement = 'withinCap' | 'atCap' | 'overCap';

/**
 * Port for everything the service needs to persist. Production
 * uses the Dynamo adapter in {@link DynamoReminderRepository}; tests
 * swap in an in-memory fake.
 */
export interface ReminderRepository {
  /** Load one user's state. Returns `null` for a brand-new user. */
  getState(userId: string): Promise<ReminderStateRecord | null>;

  /** Insert or update one user's state row. */
  putState(record: ReminderStateRecord): Promise<void>;

  /**
   * Return up to `limit` user ids whose next-due epoch is less than
   * or equal to `nowMs`. Implemented over a GSI in production so the
   * query never scans the full table. Starts from `cursor` (an
   * opaque last-evaluated-key) when provided; returns a cursor in
   * the result when more items remain.
   */
  listDueUsers(
    nowMs: number,
    limit: number,
    cursor: string | null
  ): Promise<{ readonly userIds: readonly string[]; readonly cursor: string | null }>;

  /**
   * Claim the (user, local date, slot) triple with a conditional
   * write. Returns `acquired` on first success, `alreadyClaimed`
   * when a sibling run already owns it.
   */
  tryClaimSlot(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot,
    ttlSeconds: number
  ): Promise<SlotClaimOutcome>;

  /**
   * Release a claim the caller put but could not finish (because
   * Gmail returned a definitive refusal). Idempotent. Only call this
   * when the downstream result is "definitely failed, not stuck".
   */
  releaseSlotClaim(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot
  ): Promise<void>;

  /**
   * Atomically bump the daily cap counter. The implementation uses
   * a conditional increment so two concurrent runs cannot together
   * exceed `cap`.
   */
  incrementDailyCap(utcDate: string, cap: number, ttlSeconds: number): Promise<DailyCapIncrement>;
}
