import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

import type { Clock } from '../util/Clock.js';
import type {
  DeferredEventRecord,
  ProgressRepository,
  ProgressWrite,
  ProgressWriteOutcome,
} from './ProgressRepository.js';
import type { DailySummaryRecord, ProgressStateRecord } from './ProgressStateRecord.js';

/**
 * DynamoDB-backed implementation of {@link ProgressRepository}.
 *
 * All writes go through `TransactWriteItems` so either the state
 * row, the day row and the processed-event claim commit together,
 * or none of them do. The state and day rows carry a `version`
 * number that every write guards with a conditional expression; a
 * parallel event sees `ConditionalCheckFailedException` and the
 * service retries with a fresh read.
 *
 * Processed-event claims double as the deferred-event record: the
 * exact events that should be published for this input event are
 * serialised alongside the eventId, so a retry that failed to
 * publish converges on the same payload with the same ids.
 */
export class DynamoProgressRepository implements ProgressRepository {
  public constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly stateTableName: string,
    private readonly processedEventTableName: string,
    private readonly clock: Clock
  ) {}

  public async getState(userId: string): Promise<ProgressStateRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.stateTableName,
        Key: { pk: `USER#${userId}`, sk: 'STATE' },
        ConsistentRead: true,
      })
    );
    const item = result.Item;
    if (item === undefined) {
      return null;
    }
    return DynamoProgressRepository.readState(item);
  }

  public async getDailySummary(
    userId: string,
    localDate: string
  ): Promise<DailySummaryRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.stateTableName,
        Key: { pk: `USER#${userId}`, sk: `DAY#${localDate}` },
        ConsistentRead: true,
      })
    );
    const item = result.Item;
    if (item === undefined) {
      return null;
    }
    return DynamoProgressRepository.readSummary(item);
  }

  public async applyWorkout(write: ProgressWrite): Promise<ProgressWriteOutcome> {
    const stateCondition = DynamoProgressRepository.versionCondition(write.expectedStateVersion);
    const summaryCondition = DynamoProgressRepository.versionCondition(
      write.expectedSummaryVersion
    );
    const expiresAt = this.clock.nowSeconds() + write.processedTtlSeconds;
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.processedEventTableName,
                Item: {
                  pk: `EVENT#${write.eventId}`,
                  eventId: write.eventId,
                  deferredEvents: write.deferredEvents,
                  expiresAt,
                },
                ConditionExpression: 'attribute_not_exists(pk)',
              },
            },
            {
              Put: {
                TableName: this.stateTableName,
                Item: DynamoProgressRepository.toStateItem(write.state),
                ConditionExpression: stateCondition.expression,
                ...(Object.keys(stateCondition.values).length === 0
                  ? {}
                  : { ExpressionAttributeValues: stateCondition.values }),
                ...(stateCondition.names === undefined
                  ? {}
                  : { ExpressionAttributeNames: stateCondition.names }),
              },
            },
            {
              Put: {
                TableName: this.stateTableName,
                Item: DynamoProgressRepository.toSummaryItem(write.summary),
                ConditionExpression: summaryCondition.expression,
                ...(Object.keys(summaryCondition.values).length === 0
                  ? {}
                  : { ExpressionAttributeValues: summaryCondition.values }),
                ...(summaryCondition.names === undefined
                  ? {}
                  : { ExpressionAttributeNames: summaryCondition.names }),
              },
            },
          ],
        })
      );
      return { kind: 'applied' };
    } catch (err) {
      const reasons = DynamoProgressRepository.transactReasons(err);
      if (reasons !== null && reasons[0] === 'ConditionalCheckFailed') {
        const prior = await this.loadProcessedEvent(write.eventId);
        if (prior !== null) {
          return { kind: 'alreadyProcessed', deferredEvents: prior };
        }
        return { kind: 'conflict' };
      }
      if (reasons !== null && reasons.includes('ConditionalCheckFailed')) {
        return { kind: 'conflict' };
      }
      throw err;
    }
  }

  public async putState(
    current: ProgressStateRecord,
    next: ProgressStateRecord
  ): Promise<ProgressWriteOutcome> {
    const condition = DynamoProgressRepository.versionCondition(current.version);
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.stateTableName,
                Item: DynamoProgressRepository.toStateItem(next),
                ConditionExpression: condition.expression,
                ...(Object.keys(condition.values).length === 0
                  ? {}
                  : { ExpressionAttributeValues: condition.values }),
                ...(condition.names === undefined
                  ? {}
                  : { ExpressionAttributeNames: condition.names }),
              },
            },
          ],
        })
      );
      return { kind: 'applied' };
    } catch (err) {
      const reasons = DynamoProgressRepository.transactReasons(err);
      if (reasons !== null && reasons.includes('ConditionalCheckFailed')) {
        return { kind: 'conflict' };
      }
      throw err;
    }
  }

  private async loadProcessedEvent(
    eventId: string
  ): Promise<readonly DeferredEventRecord[] | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.processedEventTableName,
        Key: { pk: `EVENT#${eventId}` },
        ConsistentRead: true,
      })
    );
    if (result.Item === undefined) {
      return null;
    }
    const events = result.Item['deferredEvents'];
    if (!Array.isArray(events)) {
      return [];
    }
    return events as DeferredEventRecord[];
  }

  private static versionCondition(expected: number | null): {
    readonly expression: string;
    readonly values: Record<string, unknown>;
    readonly names?: Record<string, string>;
  } {
    if (expected === null) {
      return { expression: 'attribute_not_exists(pk)', values: {} };
    }
    if (expected === 0) {
      return {
        expression: 'attribute_not_exists(#v) OR #v = :v',
        values: { ':v': 0 },
        names: { '#v': 'version' },
      };
    }
    return {
      expression: '#v = :v',
      values: { ':v': expected },
      names: { '#v': 'version' },
    };
  }

  private static transactReasons(err: unknown): string[] | null {
    if (err === null || typeof err !== 'object') {
      return null;
    }
    const name = (err as { name?: unknown }).name;
    if (name !== 'TransactionCanceledException') {
      return null;
    }
    const reasons = (err as { CancellationReasons?: unknown }).CancellationReasons;
    if (!Array.isArray(reasons)) {
      return null;
    }
    return reasons.map((r) => String((r as { Code?: unknown }).Code ?? ''));
  }

  private static toStateItem(record: ProgressStateRecord): Record<string, unknown> {
    return {
      pk: `USER#${record.userId}`,
      sk: 'STATE',
      userId: record.userId,
      timeZone: record.timeZone,
      xp: record.xp,
      level: record.level,
      streakDays: record.streakDays,
      freezeBalance: record.freezeBalance,
      lastActiveLocalDate: record.lastActiveLocalDate,
      dailyTarget: record.dailyTarget,
      version: record.version,
    };
  }

  private static toSummaryItem(record: DailySummaryRecord): Record<string, unknown> {
    return {
      pk: `USER#${record.userId}`,
      sk: `DAY#${record.localDate}`,
      userId: record.userId,
      localDate: record.localDate,
      targetReps: record.targetReps,
      activityCount: record.activityCount,
      targetHit: record.targetHit,
      version: record.version,
    };
  }

  private static readState(item: Record<string, unknown>): ProgressStateRecord {
    return {
      userId: String(item['userId']),
      timeZone: String(item['timeZone']),
      xp: Number(item['xp']),
      level: Number(item['level']),
      streakDays: Number(item['streakDays']),
      freezeBalance: Number(item['freezeBalance']),
      lastActiveLocalDate:
        item['lastActiveLocalDate'] === null || item['lastActiveLocalDate'] === undefined
          ? null
          : String(item['lastActiveLocalDate']),
      dailyTarget:
        item['dailyTarget'] === null || item['dailyTarget'] === undefined
          ? null
          : (item['dailyTarget'] as ProgressStateRecord['dailyTarget']),
      version: item['version'] === undefined ? 0 : Number(item['version']),
    };
  }

  private static readSummary(item: Record<string, unknown>): DailySummaryRecord {
    return {
      userId: String(item['userId']),
      localDate: String(item['localDate']),
      targetReps: Number(item['targetReps']),
      activityCount: Number(item['activityCount']),
      targetHit: Boolean(item['targetHit']),
      version: item['version'] === undefined ? 0 : Number(item['version']),
    };
  }
}
