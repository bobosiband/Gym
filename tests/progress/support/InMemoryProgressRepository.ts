import type {
  DeferredEventRecord,
  ProgressRepository,
  ProgressWrite,
  ProgressWriteOutcome,
} from '../../../services/progress/src/progress/ProgressRepository.js';
import type {
  DailySummaryRecord,
  ProgressStateRecord,
} from '../../../services/progress/src/progress/ProgressStateRecord.js';

type BeforeApplyHook = (write: ProgressWrite) => Promise<void> | void;
type BeforePutStateHook = (
  current: ProgressStateRecord,
  next: ProgressStateRecord
) => Promise<void> | void;

/**
 * In-memory {@link ProgressRepository} for tests.
 *
 * Mirrors the DynamoDB transactional guarantees:
 *
 *  - `applyWorkout` atomically writes the state row, the day row
 *    and the processed-event claim, rejecting the whole batch on a
 *    version mismatch or a replay of the same `eventId`.
 *  - `putState` writes the state row under an expected version so
 *    a concurrent workout cannot silently clobber the change.
 *
 * Tests can inject a conflict by advancing the version of a stored
 * record between the service's read and its write (see
 * {@link ProgressService.test.ts}'s concurrent-event cases).
 */
export class InMemoryProgressRepository implements ProgressRepository {
  public readonly state: Map<string, ProgressStateRecord> = new Map();
  public readonly summaries: Map<string, DailySummaryRecord> = new Map();
  public readonly processed: Map<string, readonly DeferredEventRecord[]> = new Map();
  private onBeforeApply: BeforeApplyHook | null = null;
  private onBeforePutState: BeforePutStateHook | null = null;

  public async getState(userId: string): Promise<ProgressStateRecord | null> {
    return this.state.get(userId) ?? null;
  }

  public async getDailySummary(
    userId: string,
    localDate: string
  ): Promise<DailySummaryRecord | null> {
    return this.summaries.get(`${userId}#${localDate}`) ?? null;
  }

  public async applyWorkout(write: ProgressWrite): Promise<ProgressWriteOutcome> {
    if (this.onBeforeApply !== null) {
      await this.onBeforeApply(write);
    }
    if (this.processed.has(write.eventId)) {
      return {
        kind: 'alreadyProcessed',
        deferredEvents: this.processed.get(write.eventId) ?? [],
      };
    }
    const storedState = this.state.get(write.state.userId) ?? null;
    const storedStateVersion = storedState?.version ?? 0;
    if (write.expectedStateVersion !== null && storedStateVersion !== write.expectedStateVersion) {
      return { kind: 'conflict' };
    }
    if (write.expectedStateVersion === null && storedState !== null) {
      return { kind: 'conflict' };
    }
    const summaryKey = `${write.summary.userId}#${write.summary.localDate}`;
    const storedSummary = this.summaries.get(summaryKey) ?? null;
    const storedSummaryVersion = storedSummary?.version ?? 0;
    if (
      write.expectedSummaryVersion !== null &&
      storedSummaryVersion !== write.expectedSummaryVersion
    ) {
      return { kind: 'conflict' };
    }
    if (write.expectedSummaryVersion === null && storedSummary !== null) {
      return { kind: 'conflict' };
    }
    this.state.set(write.state.userId, write.state);
    this.summaries.set(summaryKey, write.summary);
    this.processed.set(write.eventId, write.deferredEvents);
    return { kind: 'applied' };
  }

  public async putState(
    current: ProgressStateRecord,
    next: ProgressStateRecord
  ): Promise<ProgressWriteOutcome> {
    if (this.onBeforePutState !== null) {
      await this.onBeforePutState(current, next);
    }
    const stored = this.state.get(current.userId) ?? null;
    if (stored === null && current.version !== 0) {
      return { kind: 'conflict' };
    }
    if (stored !== null && stored.version !== current.version) {
      return { kind: 'conflict' };
    }
    this.state.set(next.userId, next);
    return { kind: 'applied' };
  }

  /**
   * Install a hook that runs before every `applyWorkout` call. Tests
   * use this to simulate a concurrent write: the hook mutates the
   * stored state so the write finds a newer version than it expected.
   */
  public setBeforeApply(hook: BeforeApplyHook | null): void {
    this.onBeforeApply = hook;
  }

  public setBeforePutState(hook: BeforePutStateHook | null): void {
    this.onBeforePutState = hook;
  }
}
