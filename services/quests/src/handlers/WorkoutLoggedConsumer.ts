import { workoutLoggedV1Schema } from '@gym/contracts/events/workoutLogged.v1';
import type { EventBridgeEvent } from 'aws-lambda';

import type { QuestsService } from '../service/QuestsService.js';

/**
 * EventBridge consumer for `workout.logged.v1`. Dedupes and reports
 * per-user progress to the quests state.
 */
export class WorkoutLoggedConsumer {
  public constructor(private readonly service: QuestsService) {}

  public async handle(event: EventBridgeEvent<string, unknown>): Promise<void> {
    const parsed = workoutLoggedV1Schema.safeParse(event.detail);
    if (!parsed.success) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          service: 'quests.workoutLogged',
          message: 'invalid event payload',
          issues: parsed.error.issues.map((issue) => issue.message),
        })
      );
      return;
    }
    await this.service.handleWorkoutLogged(parsed.data);
  }
}
