import type { QuestLineStateRecord, QuestUserHeaderRecord } from './QuestStateRecord.js';

/**
 * Deferred event stored with the processed-event claim. Same
 * pattern as `services/progress`: the exact payload the service
 * wants to publish is written with the claim so a retry after a
 * publish failure replays the same ids.
 */
export interface DeferredEventRecord {
  readonly eventId: string;
  readonly detailType: string;
  readonly detail: Record<string, unknown>;
}

/**
 * One transactional write: the header, the active line's state,
 * and the processed-event claim commit together or not at all.
 */
export interface QuestWrite {
  readonly header: QuestUserHeaderRecord;
  readonly expectedHeaderVersion: number | null;
  readonly line: QuestLineStateRecord;
  readonly expectedLineVersion: number | null;
  readonly deferredEvents: readonly DeferredEventRecord[];
  readonly eventId: string;
  readonly processedTtlSeconds: number;
}

export type QuestWriteOutcome =
  | { readonly kind: 'applied' }
  | {
      readonly kind: 'alreadyProcessed';
      readonly deferredEvents: readonly DeferredEventRecord[];
    }
  | { readonly kind: 'conflict' };

export interface QuestHeaderWrite {
  readonly current: QuestUserHeaderRecord;
  readonly next: QuestUserHeaderRecord;
}

export interface QuestLineWrite {
  readonly current: QuestLineStateRecord;
  readonly next: QuestLineStateRecord;
}

/**
 * Persistence boundary for the quests service. Same transactional
 * shape as `ProgressRepository`.
 */
export interface QuestRepository {
  getHeader(userId: string): Promise<QuestUserHeaderRecord | null>;
  getLine(userId: string, questLineId: string): Promise<QuestLineStateRecord | null>;
  listLines(userId: string): Promise<readonly QuestLineStateRecord[]>;
  applyWorkout(write: QuestWrite): Promise<QuestWriteOutcome>;
  /**
   * Unconditional dual write for owner-initiated paths
   * (PUT /quests/me/position). Both rows commit under their
   * expected versions; a parallel workout cannot clobber the
   * change.
   */
  putHeaderAndLine(
    headerWrite: QuestHeaderWrite,
    lineWrite: QuestLineWrite | null
  ): Promise<QuestWriteOutcome>;
}
