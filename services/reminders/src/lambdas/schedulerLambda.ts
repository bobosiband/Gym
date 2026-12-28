import type { Handler } from 'aws-lambda';

import { LambdaRuntime } from './LambdaRuntime.js';

const DEADLINE_SAFETY_MS = 15_000;
const MAX_USERS_PER_RUN = 500;

/**
 * Entry point for the 15-minute EventBridge rule. Walks the
 * `byDueBucket` GSI and dispatches each due user through
 * {@link RemindersService.attemptSendForUser}. The deadline gives
 * Lambda enough slack to finish the in-flight user even on the
 * last iteration before the EventBridge-configured timeout fires.
 */
export const handler: Handler = async (_event, context) => {
  void _event;
  const runtime = await LambdaRuntime.getRuntime();
  const remainingMs = context?.getRemainingTimeInMillis?.() ?? 60_000;
  const deadlineMs = Date.now() + Math.max(5_000, remainingMs - DEADLINE_SAFETY_MS);
  const nowMs = Date.now();
  const outcome = await runtime.service.runScheduler(nowMs, MAX_USERS_PER_RUN, deadlineMs);
  console.log(
    JSON.stringify({
      level: 'info',
      service: 'reminders.scheduler',
      message: 'tick complete',
      processed: outcome.processed,
      outcomes: outcome.outcomes,
    })
  );
  return outcome;
};
