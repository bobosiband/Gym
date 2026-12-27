import type { EventBridgeEvent } from 'aws-lambda';
import { SSMClient } from '@aws-sdk/client-ssm';

import { EventForwarder, NonRetryableWorkerError } from '../forwarder/EventForwarder.js';
import { SsmInternalKeyReader } from '../forwarder/SsmInternalKeyReader.js';

type ForwarderDetailType = 'workout.logged.v1' | 'progress.level_up.v1';

let cachedForwarder: EventForwarder | null = null;

/**
 * EventBridge entry: receives one event, forwards it to the
 * achievements Cloudflare Worker at `POST /events` with the shared
 * `X-Internal-Events-Key` header.
 *
 * On a 5xx response, network failure, or timeout the handler throws
 * so EventBridge retries. On a 4xx the forwarder throws a
 * {@link NonRetryableWorkerError} which this wrapper swallows so the
 * event is not re-delivered.
 */
export const handler = async (
  event: EventBridgeEvent<ForwarderDetailType, unknown>
): Promise<void> => {
  const forwarder = getForwarder();
  try {
    await forwarder.forward({ detailType: event['detail-type'], detail: event.detail });
  } catch (err) {
    if (err instanceof NonRetryableWorkerError) {
      return;
    }
    throw err;
  }
};

/**
 * Build (and cache across warm invocations) the forwarder. Reads the
 * target URL and SSM parameter name from the Lambda environment so
 * the stack can swap targets without a code change.
 */
function getForwarder(): EventForwarder {
  if (cachedForwarder !== null) {
    return cachedForwarder;
  }
  const url = requireEnv('ACHIEVEMENTS_EVENTS_URL');
  const parameterName = requireEnv('INTERNAL_EVENTS_KEY_SSM_PARAM');
  const region = process.env['AWS_REGION'];
  const client = new SSMClient(region !== undefined ? { region } : {});
  const keyReader = new SsmInternalKeyReader(client, parameterName);
  const httpFetch = async (
    input: string,
    init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }
  ): Promise<{ status: number; statusText: string }> => {
    const response = await fetch(input, init);
    return { status: response.status, statusText: response.statusText };
  };
  cachedForwarder = new EventForwarder({ eventsUrl: url, keyReader, httpFetch });
  return cachedForwarder;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`${name} must be set on the Lambda environment`);
  }
  return value;
}
