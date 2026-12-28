import type { Handler } from 'aws-lambda';

import { EmailTemplate } from '../email/EmailTemplate.js';
import type { RemindersApi } from '@gym/contracts';
import { LambdaRuntime } from './LambdaRuntime.js';

const DEADLINE_SAFETY_MS = 15_000;
const MAX_USERS_PER_RUN = 500;

/**
 * Entry point for the 15-minute EventBridge rule. Walks the
 * `byDueBucket` GSI and dispatches each due user through
 * {@link RemindersService.attemptSendForUser}. The deadline gives
 * Lambda enough slack to finish the in-flight user even on the
 * last iteration before the EventBridge-configured timeout fires.
 *
 * The handler also supports an owner-only test invocation shape:
 * `{ testSend: { slot, to, remainingToday?, repsPerDay?, repsToday?,
 *   effectiveStreakDays?, freezeAvailable?, includeCountdown? } }`.
 * It renders the template for the given slot and hands it to the
 * production channel. There is no public HTTP route for this; it is
 * reachable only via `aws lambda invoke`, which already requires
 * `lambda:InvokeFunction` on the function's ARN.
 */
export const handler: Handler = async (event, context) => {
  const runtime = await LambdaRuntime.getRuntime();
  if (isTestSendEvent(event)) {
    return await runTestSend(runtime, event.testSend);
  }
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

interface TestSendPayload {
  readonly slot: RemindersApi.ReminderSlot;
  readonly to: string;
  readonly remainingToday?: number | null;
  readonly repsPerDay?: number | null;
  readonly repsToday?: number;
  readonly effectiveStreakDays?: number;
  readonly freezeAvailable?: boolean;
  readonly includeCountdown?: boolean;
}

function isTestSendEvent(event: unknown): event is { testSend: TestSendPayload } {
  if (typeof event !== 'object' || event === null) {
    return false;
  }
  const payload = (event as { testSend?: unknown }).testSend;
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const p = payload as Record<string, unknown>;
  return (
    typeof p['slot'] === 'string' &&
    typeof p['to'] === 'string' &&
    (p['slot'] === 'morning' || p['slot'] === 'midday' || p['slot'] === 'lastCall')
  );
}

async function runTestSend(
  runtime: Awaited<ReturnType<typeof LambdaRuntime.getRuntime>>,
  payload: TestSendPayload
): Promise<{ readonly testSend: 'sent' | 'rejected' | 'unknown' }> {
  const nowMs = runtime.clock.nowMs();
  const localDate = new Date(nowMs).toISOString().slice(0, 10);
  const includeCountdown = payload.includeCountdown ?? payload.slot === 'lastCall';
  let countdownImageUrl: string | null = null;
  if (includeCountdown) {
    const countdownToken = runtime.tokens.signCountdown({
      endOfDayUtcMs: nowMs + 2 * 60 * 60 * 1000,
      issuedAtMs: nowMs,
    });
    countdownImageUrl = `${runtime.env.COUNTDOWN_BASE_URL}/reminders/countdown/${encodeURIComponent(countdownToken)}.gif`;
  }
  const unsubscribeUrl = `${runtime.env.UNSUBSCRIBE_BASE_URL}/reminders/unsubscribe?token=${encodeURIComponent(
    runtime.tokens.signUnsubscribe({ userId: 'test-send', issuedAtMs: nowMs })
  )}`;
  const rendered = EmailTemplate.render({
    slot: payload.slot,
    localDate,
    remainingToday: payload.remainingToday ?? (payload.slot === 'lastCall' ? 18 : 60),
    repsPerDay: payload.repsPerDay ?? 100,
    repsToday: payload.repsToday ?? (payload.slot === 'lastCall' ? 82 : 40),
    effectiveStreakDays: payload.effectiveStreakDays ?? 4,
    freezeAvailable: payload.freezeAvailable ?? false,
    countdownImageUrl,
    openAppUrl: runtime.config.openAppUrl,
    unsubscribeUrl,
  });
  const outcome = await runtime.channel.send({
    to: payload.to,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: rendered.headers,
  });
  return { testSend: outcome };
}
