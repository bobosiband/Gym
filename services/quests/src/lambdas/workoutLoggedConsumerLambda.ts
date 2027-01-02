import type { EventBridgeEvent } from 'aws-lambda';

import { EnvReader } from '../Env.js';
import { WorkoutLoggedConsumer } from '../handlers/WorkoutLoggedConsumer.js';
import { QuestsRuntimeFactory, type QuestsRuntime } from '../service/QuestsRuntimeFactory.js';

let runtime: Promise<QuestsRuntime> | null = null;

export const handler = async (event: EventBridgeEvent<string, unknown>): Promise<void> => {
  if (runtime === null) {
    runtime = QuestsRuntimeFactory.build(EnvReader.readFromProcess());
  }
  const resolved = await runtime;
  const consumer = new WorkoutLoggedConsumer(resolved.service);
  await consumer.handle(event);
};
