import type { RemindersApi } from '@gym/contracts';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
} from '@aws-sdk/lib-dynamodb';

import type {
  DailyCapIncrement,
  ReminderRepository,
  SlotClaimOutcome,
} from './ReminderRepository.js';
import type { ReminderStateRecord } from './ReminderStateRecord.js';

const STATE_SK = 'STATE';
const DUE_INDEX_NAME = 'byDueBucket';
const DUE_PARTITION_VALUE = 'DUE';

/**
 * DynamoDB adapter for {@link ReminderRepository}.
 *
 * Table layout (one physical table, no cross-item transactions):
 *
 *  - pk = `USER#<userId>`, sk = `STATE`: one row per user with
 *    settings, time zone, email and the next-due epoch. The GSI
 *    `byDueBucket` is a sparse, hash+range index partitioned on the
 *    constant `DUE_PARTITION_VALUE` with `nextDueAtMs` as the range
 *    key so the scheduler can `KeyConditionExpression` over the
 *    due window without a scan.
 *  - pk = `USER#<userId>`, sk = `CLAIM#<localDate>#<slot>`: one
 *    row per sent/sending slot with a DynamoDB TTL on `expiresAt`.
 *    The conditional-write pattern is attribute_not_exists(pk).
 *  - pk = `CAP#<utcDate>`, sk = `COUNT`: one row per UTC date with
 *    a conditional UpdateExpression that bumps a counter and
 *    rejects at the cap.
 */
export class DynamoReminderRepository implements ReminderRepository {
  public constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  public async getState(userId: string): Promise<ReminderStateRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${userId}`, sk: STATE_SK },
      })
    );
    if (!result.Item) {
      return null;
    }
    return DynamoReminderRepository.itemToState(result.Item);
  }

  public async putState(record: ReminderStateRecord): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `USER#${record.userId}`,
          sk: STATE_SK,
          userId: record.userId,
          timeZone: record.timeZone,
          settings: record.settings,
          email: record.email,
          nextDueAtMs: record.nextDueAtMs,
          lastCountedLocalDate: record.lastCountedLocalDate,
          createdAtMs: record.createdAtMs,
          updatedAtMs: record.updatedAtMs,
          gsi1pk: DUE_PARTITION_VALUE,
          gsi1sk: record.nextDueAtMs,
        },
      })
    );
  }

  public async listDueUsers(
    nowMs: number,
    limit: number,
    cursor: string | null
  ): Promise<{ readonly userIds: readonly string[]; readonly cursor: string | null }> {
    const exclusiveStartKey =
      cursor === null ? undefined : DynamoReminderRepository.decodeCursor(cursor);
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: DUE_INDEX_NAME,
        KeyConditionExpression: 'gsi1pk = :p AND gsi1sk <= :t',
        ExpressionAttributeValues: {
          ':p': DUE_PARTITION_VALUE,
          ':t': nowMs,
        },
        Limit: limit,
        ...(exclusiveStartKey === undefined ? {} : { ExclusiveStartKey: exclusiveStartKey }),
      })
    );
    const userIds: string[] = [];
    for (const item of result.Items ?? []) {
      const userId = item['userId'];
      if (typeof userId === 'string') {
        userIds.push(userId);
      }
    }
    const nextCursor =
      result.LastEvaluatedKey === undefined
        ? null
        : DynamoReminderRepository.encodeCursor(result.LastEvaluatedKey);
    return { userIds, cursor: nextCursor };
  }

  public async tryClaimSlot(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot,
    ttlSeconds: number
  ): Promise<SlotClaimOutcome> {
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            pk: `USER#${userId}`,
            sk: `CLAIM#${localDate}#${slot}`,
            userId,
            localDate,
            slot,
            status: 'sending',
            expiresAt,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        })
      );
      return 'acquired';
    } catch (err) {
      if (DynamoReminderRepository.isConditionalCheckFailed(err)) {
        return 'alreadyClaimed';
      }
      throw err;
    }
  }

  public async releaseSlotClaim(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot
  ): Promise<void> {
    await this.client.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${userId}`, sk: `CLAIM#${localDate}#${slot}` },
      })
    );
  }

  public async incrementDailyCap(
    utcDate: string,
    cap: number,
    ttlSeconds: number
  ): Promise<DailyCapIncrement> {
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `CAP#${utcDate}`, sk: 'COUNT' },
          UpdateExpression:
            'SET #c = if_not_exists(#c, :zero) + :one, #e = if_not_exists(#e, :ttl)',
          ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
          ExpressionAttributeNames: { '#c': 'count', '#e': 'expiresAt' },
          ExpressionAttributeValues: {
            ':zero': 0,
            ':one': 1,
            ':cap': cap,
            ':ttl': expiresAt,
          },
          ReturnValues: 'ALL_NEW',
        })
      );
      const count = Number(result.Attributes?.['count'] ?? 0);
      return count >= cap ? 'atCap' : 'withinCap';
    } catch (err) {
      if (DynamoReminderRepository.isConditionalCheckFailed(err)) {
        return 'overCap';
      }
      throw err;
    }
  }

  private static isConditionalCheckFailed(err: unknown): boolean {
    return (
      err !== null &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name: unknown }).name === 'ConditionalCheckFailedException'
    );
  }

  private static encodeCursor(key: Record<string, unknown>): string {
    return Buffer.from(JSON.stringify(key)).toString('base64url');
  }

  private static decodeCursor(cursor: string): Record<string, unknown> {
    try {
      return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      return {};
    }
  }

  private static itemToState(item: Record<string, unknown>): ReminderStateRecord {
    const settingsRaw = (item['settings'] as Partial<RemindersApi.RemindersSettings>) ?? {};
    const settings: RemindersApi.RemindersSettings = {
      enabled: settingsRaw.enabled === true,
      morning: settingsRaw.morning !== false,
      midday: settingsRaw.midday !== false,
      lastCall: settingsRaw.lastCall !== false,
    };
    return {
      userId: String(item['userId']),
      timeZone: String(item['timeZone'] ?? 'UTC'),
      settings,
      email: typeof item['email'] === 'string' ? (item['email'] as string) : null,
      nextDueAtMs: Number(item['nextDueAtMs'] ?? 0),
      lastCountedLocalDate:
        typeof item['lastCountedLocalDate'] === 'string'
          ? (item['lastCountedLocalDate'] as string)
          : null,
      createdAtMs: Number(item['createdAtMs'] ?? 0),
      updatedAtMs: Number(item['updatedAtMs'] ?? 0),
    };
  }
}
