import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { CountdownRenderer } from '../countdown/CountdownRenderer.js';
import { ApiResponder } from '../http/ApiResponder.js';
import { SignedTokens } from '../tokens/SignedTokens.js';
import type { Clock } from '../util/Clock.js';

const NO_CACHE_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
  pragma: 'no-cache',
  expires: '0',
  'content-type': 'image/gif',
};

/**
 * Handler for `GET /reminders/countdown/{token}.gif`.
 *
 * Decodes the signed token (end-of-day UTC epoch, no userId),
 * computes `max(0, endOfDay - now)` on the server clock, and
 * renders either a live 60-frame animated GIF that ticks once per
 * second or a still "day has ended" frame once the deadline has
 * passed. Responses are returned as real binary; no logging of
 * opens, no counting, no tracking pixel behaviour.
 */
export class CountdownHandler {
  public constructor(
    private readonly tokens: SignedTokens,
    private readonly clock: Clock
  ) {}

  public async handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const rawToken = event.pathParameters?.['token'] ?? '';
    const token = rawToken.replace(/\.gif$/i, '');
    if (token.length === 0) {
      return ApiResponder.binary(400, CountdownRenderer.renderEnded(), NO_CACHE_HEADERS);
    }
    const payload = this.tokens.verifyCountdown(token);
    if (payload === null) {
      return ApiResponder.binary(400, CountdownRenderer.renderEnded(), NO_CACHE_HEADERS);
    }
    const nowMs = this.clock.nowMs();
    const remainingSeconds = Math.floor((payload.endOfDayUtcMs - nowMs) / 1000);
    if (remainingSeconds <= 0) {
      return ApiResponder.binary(200, CountdownRenderer.renderEnded(), NO_CACHE_HEADERS);
    }
    const bytes = CountdownRenderer.renderLive(remainingSeconds);
    return ApiResponder.binary(200, bytes, NO_CACHE_HEADERS);
  }
}
