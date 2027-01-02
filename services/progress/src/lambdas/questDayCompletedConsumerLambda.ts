import type { EventBridgeEvent } from 'aws-lambda';

import { EnvReader } from '../Env.js';
import { QuestDayCompletedConsumer } from '../handlers/QuestDayCompletedConsumer.js';
import { ProgressRuntimeFactory, type ProgressRuntime } from '../service/ProgressRuntimeFactory.js';

let runtime: Promise<ProgressRuntime> | null = null;

/**
 * EventBridge consumer entry for `quest.day_completed.v1`. Awards
 * the quest's bonus gains and extends the streak if the day was
 * not already counted.
 */
export const handler = async (event: EventBridgeEvent<string, unknown>): Promise<void> => {
  if (runtime === null) {
    runtime = ProgressRuntimeFactory.build(EnvReader.readFromProcess());
  }
  const resolved = await runtime;
  const consumer = new QuestDayCompletedConsumer(resolved.service);
  await consumer.handle(event);
};
