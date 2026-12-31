import { questDayCompletedV1Schema } from '@gym/contracts/events/questDayCompleted.v1';
import type { EventBridgeEvent } from 'aws-lambda';

import type { ProgressService } from '../progress/ProgressService.js';

/**
 * EventBridge consumer for `quest.day_completed.v1`.
 *
 * Mirrors the shape of {@link WorkoutLoggedConsumer}. Invalid
 * payloads are logged and swallowed so EventBridge does not retry a
 * poison message indefinitely; transient service errors propagate so
 * the Lambda retries.
 *
 * The consumer passes the EventBridge envelope `source` into the
 * service so the service can refuse an event from an untrusted
 * publisher.
 */
export class QuestDayCompletedConsumer {
  public constructor(private readonly service: ProgressService) {}

  public async handle(event: EventBridgeEvent<string, unknown>): Promise<void> {
    const parsed = questDayCompletedV1Schema.safeParse(event.detail);
    if (!parsed.success) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          service: 'progress.questDayCompleted',
          message: 'invalid event payload',
          issues: parsed.error.issues.map((issue) => issue.message),
        })
      );
      return;
    }
    await this.service.handleQuestDayCompleted(parsed.data, event.source);
  }
}
