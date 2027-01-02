import { questWeekCompletedV1Schema } from '@gym/contracts/events/questWeekCompleted.v1';
import type { EventBridgeEvent } from 'aws-lambda';

import type { ProgressService } from '../progress/ProgressService.js';

/**
 * EventBridge consumer for `quest.week_completed.v1`. Same handling
 * rules as {@link QuestDayCompletedConsumer}.
 */
export class QuestWeekCompletedConsumer {
  public constructor(private readonly service: ProgressService) {}

  public async handle(event: EventBridgeEvent<string, unknown>): Promise<void> {
    const parsed = questWeekCompletedV1Schema.safeParse(event.detail);
    if (!parsed.success) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          service: 'progress.questWeekCompleted',
          message: 'invalid event payload',
          issues: parsed.error.issues.map((issue) => issue.message),
        })
      );
      return;
    }
    await this.service.handleQuestWeekCompleted(parsed.data, event.source);
  }
}
