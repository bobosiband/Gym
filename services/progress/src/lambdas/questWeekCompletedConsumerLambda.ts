import type { EventBridgeEvent } from 'aws-lambda';

import { EnvReader } from '../Env.js';
import { QuestWeekCompletedConsumer } from '../handlers/QuestWeekCompletedConsumer.js';
import { ProgressRuntimeFactory, type ProgressRuntime } from '../service/ProgressRuntimeFactory.js';

let runtime: Promise<ProgressRuntime> | null = null;

/**
 * EventBridge consumer entry for `quest.week_completed.v1`. Grants
 * freezes capped by both the service and the event schema.
 */
export const handler = async (event: EventBridgeEvent<string, unknown>): Promise<void> => {
  if (runtime === null) {
    runtime = ProgressRuntimeFactory.build(EnvReader.readFromProcess());
  }
  const resolved = await runtime;
  const consumer = new QuestWeekCompletedConsumer(resolved.service);
  await consumer.handle(event);
};
