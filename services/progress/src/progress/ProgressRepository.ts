import type { DailySummaryRecord, ProgressStateRecord } from './ProgressStateRecord.js';

/**
 * Deferred event that the service wants EventBridge to receive,
 * stored alongside the processed-event claim so a retry re-publishes
 * the same payload with the same ids. The repository writes these
 * as part of the same DynamoDB transaction as the state and summary
 * row, so a half-written outcome is impossible.
 */
export interface DeferredEventRecord {
  readonly eventId: string;
  readonly detailType: string;
  readonly detail: Record<string, unknown>;
}

/**
 * Snapshot of everything the service wants to write for one input
 * event. All writes land in a single DynamoDB `TransactWrite` so
 * either all three rows commit or none do.
 *
 *  - `expectedStateVersion`: the version the service read for the
 *    state row. The write succeeds only if the stored version is
 *    equal.
 *  - `expectedSummaryVersion`: same semantics for the day row.
 *    `undefined` means "no summary row yet" and the write is
 *    expected to insert.
 */
export interface ProgressWrite {
  readonly state: ProgressStateRecord;
  readonly expectedStateVersion: number | null;
  readonly summary: DailySummaryRecord;
  readonly expectedSummaryVersion: number | null;
  readonly deferredEvents: readonly DeferredEventRecord[];
  readonly eventId: string;
  readonly processedTtlSeconds: number;
}

/**
 * Outcome of a {@link ProgressRepository.applyWorkout} attempt.
 *
 *  - `kind: 'applied'`: the transaction committed and the caller
 *    MUST now publish every `deferredEvents` event under its exact
 *    id. If publish fails the caller SHOULD throw so the Lambda
 *    retries with the same input and the stored processed-event
 *    record returns `alreadyProcessed`.
 *  - `kind: 'alreadyProcessed'`: a prior attempt already committed
 *    this event. The caller re-publishes `deferredEvents` so a
 *    retry that reached DynamoDB but failed to publish converges.
 *  - `kind: 'conflict'`: either the state or the day row changed
 *    under the caller's feet. The caller re-reads and re-runs the
 *    rule step. After a bounded number of retries the service
 *    raises.
 */
export type ProgressWriteOutcome =
  | { readonly kind: 'applied' }
  | {
      readonly kind: 'alreadyProcessed';
      readonly deferredEvents: readonly DeferredEventRecord[];
    }
  | { readonly kind: 'conflict' };

/**
 * Persistence boundary for the progress service.
 *
 * The AWS binding lives in `DynamoProgressRepository`;
 * `tests/progress/support/` ships an in-memory fake that lets the
 * service be exercised without AWS.
 */
export interface ProgressRepository {
  /**
   * Fetch the user's state. Strongly consistent so an in-flight
   * event never observes a stale version. Returns `null` for a brand
   * new user.
   */
  getState(userId: string): Promise<ProgressStateRecord | null>;

  /**
   * Fetch a daily summary. Strongly consistent. `null` when there
   * is no row for the day.
   */
  getDailySummary(userId: string, localDate: string): Promise<DailySummaryRecord | null>;

  /**
   * Transactional write of the state row and the day row with the
   * processed-event claim. Rejected cleanly as `conflict` if either
   * version check fails or `alreadyProcessed` if the eventId has
   * already been claimed.
   */
  applyWorkout(write: ProgressWrite): Promise<ProgressWriteOutcome>;

  /**
   * Unconditional state-only write for owner-initiated paths
   * (set time zone, set daily target, grant freezes, seed a new
   * user). Still bumps the state version with an optimistic
   * condition so a parallel workout cannot clobber the change.
   */
  putState(current: ProgressStateRecord, next: ProgressStateRecord): Promise<ProgressWriteOutcome>;
}
