import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

import type { Clock } from '../util/Clock.js';
import type {
  DeferredEventRecord,
  QuestHeaderWrite,
  QuestLineWrite,
  QuestRepository,
  QuestWrite,
  QuestWriteOutcome,
} from './QuestRepository.js';
import type {
  QuestLineStateRecord,
  QuestUserHeaderRecord,
  ReportCardRecord,
} from './QuestStateRecord.js';

/**
 * DynamoDB-backed quest repository. Single table, pk = `USER#<userId>`.
 *
 *  - sk = `HEADER`: the user header row.
 *  - sk = `LINE#<questLineId>`: one row per quest line the user has
 *    picked, carrying the state for that line.
 *  - sk = `EVENT#<eventId>`: processed-event claim that also stores
 *    the deferred events to publish. TTL on `expiresAt`.
 *
 * Every write that mutates state goes through TransactWriteItems
 * under per-row version conditions, mirroring the progress service
 * so a parallel workout cannot clobber an owner-initiated change.
 */
export class DynamoQuestRepository implements QuestRepository {
  public constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly clock: Clock
  ) {}

  public async getHeader(userId: string): Promise<QuestUserHeaderRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${userId}`, sk: 'HEADER' },
        ConsistentRead: true,
      })
    );
    if (result.Item === undefined) return null;
    return DynamoQuestRepository.readHeader(result.Item);
  }

  public async getLine(userId: string, questLineId: string): Promise<QuestLineStateRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${userId}`, sk: `LINE#${questLineId}` },
        ConsistentRead: true,
      })
    );
    if (result.Item === undefined) return null;
    return DynamoQuestRepository.readLine(result.Item);
  }

  public async listLines(userId: string): Promise<readonly QuestLineStateRecord[]> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :sk)',
        ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':sk': 'LINE#' },
        ConsistentRead: true,
      })
    );
    return (result.Items ?? []).map((item) => DynamoQuestRepository.readLine(item));
  }

  public async listReportCards(userId: string): Promise<readonly ReportCardRecord[]> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :sk)',
        ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':sk': 'REPORTCARD#' },
        ConsistentRead: true,
      })
    );
    return (result.Items ?? []).map((item) => DynamoQuestRepository.readReportCard(item));
  }

  public async applyWorkout(write: QuestWrite): Promise<QuestWriteOutcome> {
    const headerCondition = DynamoQuestRepository.versionCondition(write.expectedHeaderVersion);
    const lineCondition = DynamoQuestRepository.versionCondition(write.expectedLineVersion);
    const expiresAt = this.clock.nowSeconds() + write.processedTtlSeconds;
    const items: Array<Record<string, unknown>> = [
      {
        Put: {
          TableName: this.tableName,
          Item: {
            pk: `USER#${write.header.userId}`,
            sk: `EVENT#${write.eventId}`,
            eventId: write.eventId,
            deferredEvents: write.deferredEvents,
            expiresAt,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: DynamoQuestRepository.toHeaderItem(write.header),
          ConditionExpression: headerCondition.expression,
          ...(Object.keys(headerCondition.values).length === 0
            ? {}
            : { ExpressionAttributeValues: headerCondition.values }),
          ...(headerCondition.names === undefined
            ? {}
            : { ExpressionAttributeNames: headerCondition.names }),
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: DynamoQuestRepository.toLineItem(write.line),
          ConditionExpression: lineCondition.expression,
          ...(Object.keys(lineCondition.values).length === 0
            ? {}
            : { ExpressionAttributeValues: lineCondition.values }),
          ...(lineCondition.names === undefined
            ? {}
            : { ExpressionAttributeNames: lineCondition.names }),
        },
      },
    ];
    for (const card of write.reportCards ?? []) {
      items.push({
        Put: {
          TableName: this.tableName,
          Item: DynamoQuestRepository.toReportCardItem(card),
          // Written exactly once; a replay leaves the stored card
          // unchanged.
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      });
    }
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: items }));
      return { kind: 'applied' };
    } catch (err) {
      const reasons = DynamoQuestRepository.transactReasons(err);
      if (reasons !== null && reasons[0] === 'ConditionalCheckFailed') {
        const prior = await this.loadProcessed(write.header.userId, write.eventId);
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

  public async putHeaderAndLine(
    headerWrite: QuestHeaderWrite,
    lineWrite: QuestLineWrite | null
  ): Promise<QuestWriteOutcome> {
    const headerCondition = DynamoQuestRepository.versionCondition(headerWrite.current.version);
    const items: Array<Record<string, unknown>> = [
      {
        Put: {
          TableName: this.tableName,
          Item: DynamoQuestRepository.toHeaderItem(headerWrite.next),
          ConditionExpression: headerCondition.expression,
          ...(Object.keys(headerCondition.values).length === 0
            ? {}
            : { ExpressionAttributeValues: headerCondition.values }),
          ...(headerCondition.names === undefined
            ? {}
            : { ExpressionAttributeNames: headerCondition.names }),
        },
      },
    ];
    if (lineWrite !== null) {
      const lineCondition = DynamoQuestRepository.versionCondition(lineWrite.current.version);
      items.push({
        Put: {
          TableName: this.tableName,
          Item: DynamoQuestRepository.toLineItem(lineWrite.next),
          ConditionExpression: lineCondition.expression,
          ...(Object.keys(lineCondition.values).length === 0
            ? {}
            : { ExpressionAttributeValues: lineCondition.values }),
          ...(lineCondition.names === undefined
            ? {}
            : { ExpressionAttributeNames: lineCondition.names }),
        },
      });
    }
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: items }));
      return { kind: 'applied' };
    } catch (err) {
      const reasons = DynamoQuestRepository.transactReasons(err);
      if (reasons !== null && reasons.includes('ConditionalCheckFailed')) {
        return { kind: 'conflict' };
      }
      throw err;
    }
  }

  private async loadProcessed(
    userId: string,
    eventId: string
  ): Promise<readonly DeferredEventRecord[] | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${userId}`, sk: `EVENT#${eventId}` },
        ConsistentRead: true,
      })
    );
    if (result.Item === undefined) return null;
    const events = result.Item['deferredEvents'];
    if (!Array.isArray(events)) return [];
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
    if (err === null || typeof err !== 'object') return null;
    const name = (err as { name?: unknown }).name;
    if (name !== 'TransactionCanceledException') return null;
    const reasons = (err as { CancellationReasons?: unknown }).CancellationReasons;
    if (!Array.isArray(reasons)) return null;
    return reasons.map((r) => String((r as { Code?: unknown }).Code ?? ''));
  }

  private static toHeaderItem(record: QuestUserHeaderRecord): Record<string, unknown> {
    return {
      pk: `USER#${record.userId}`,
      sk: 'HEADER',
      userId: record.userId,
      activeQuestLineId: record.activeQuestLineId,
      lastKnownTimeZone: record.lastKnownTimeZone,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      version: record.version,
    };
  }

  private static toLineItem(record: QuestLineStateRecord): Record<string, unknown> {
    return {
      pk: `USER#${record.userId}`,
      sk: `LINE#${record.questLineId}`,
      userId: record.userId,
      questLineId: record.questLineId,
      stageId: record.stageId,
      gradeId: record.gradeId,
      weekStartLocalDate: record.weekStartLocalDate,
      daysThisWeek: record.daysThisWeek,
      goodWeeksInARow: record.goodWeeksInARow,
      lastWeekPassed: record.lastWeekPassed,
      stagesCompleted: record.stagesCompleted,
      finishedLineAt: record.finishedLineAt,
      updatedAt: record.updatedAt,
      version: record.version,
    };
  }

  private static readHeader(item: Record<string, unknown>): QuestUserHeaderRecord {
    return {
      userId: String(item['userId']),
      activeQuestLineId:
        item['activeQuestLineId'] === null || item['activeQuestLineId'] === undefined
          ? null
          : String(item['activeQuestLineId']),
      lastKnownTimeZone: String(item['lastKnownTimeZone'] ?? 'UTC'),
      createdAt: String(item['createdAt'] ?? new Date(0).toISOString()),
      updatedAt: String(item['updatedAt'] ?? new Date(0).toISOString()),
      version: item['version'] === undefined ? 0 : Number(item['version']),
    };
  }

  private static toReportCardItem(record: ReportCardRecord): Record<string, unknown> {
    return {
      pk: `USER#${record.userId}`,
      sk: `REPORTCARD#${record.questLineId}#${record.stageId}`,
      userId: record.userId,
      questLineId: record.questLineId,
      stageId: record.stageId,
      stageTitle: record.stageTitle,
      graduation: record.graduation,
      gradesCompleted: record.gradesCompleted,
      completedAt: record.completedAt,
    };
  }

  private static readReportCard(item: Record<string, unknown>): ReportCardRecord {
    return {
      userId: String(item['userId']),
      questLineId: String(item['questLineId']),
      stageId: String(item['stageId']),
      stageTitle: String(item['stageTitle']),
      graduation: Boolean(item['graduation']),
      gradesCompleted: Array.isArray(item['gradesCompleted'])
        ? (item['gradesCompleted'] as string[])
        : [],
      completedAt: String(item['completedAt']),
    };
  }

  private static readLine(item: Record<string, unknown>): QuestLineStateRecord {
    return {
      userId: String(item['userId']),
      questLineId: String(item['questLineId']),
      stageId: String(item['stageId']),
      gradeId: String(item['gradeId']),
      weekStartLocalDate: String(item['weekStartLocalDate']),
      daysThisWeek: Array.isArray(item['daysThisWeek'])
        ? (item['daysThisWeek'] as QuestLineStateRecord['daysThisWeek'])
        : [],
      goodWeeksInARow: Number(item['goodWeeksInARow'] ?? 0),
      lastWeekPassed: Boolean(item['lastWeekPassed']),
      stagesCompleted: Array.isArray(item['stagesCompleted'])
        ? (item['stagesCompleted'] as string[])
        : [],
      finishedLineAt:
        item['finishedLineAt'] === null || item['finishedLineAt'] === undefined
          ? null
          : String(item['finishedLineAt']),
      updatedAt: String(item['updatedAt']),
      version: item['version'] === undefined ? 0 : Number(item['version']),
    };
  }
}
