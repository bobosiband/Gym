import type { ForwardableEvent } from './ForwardableEvent.js';
import { FORWARDABLE_DETAIL_TYPES } from './ForwardableEvent.js';
import type { TimeZoneLookup } from '@gym/sigv4-time-zone-lookup';

/**
 * Minimal fetch interface the forwarder depends on. Mirrors the real
 * `fetch` signature so tests can inject a stub, and production injects
 * the Node global.
 */
export type ForwarderFetch = (
  input: string,
  init: {
    readonly method: 'POST';
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal: AbortSignal;
  }
) => Promise<{ readonly status: number; readonly statusText: string }>;

/**
 * Port for secret reads. Kept abstract so the handler never knows
 * whether it is going to SSM, Secrets Manager, or an in-memory fake
 * during tests.
 */
export interface InternalKeyReader {
  read(): Promise<string>;
}

/**
 * Construction options for {@link EventForwarder}. The timeout is a
 * named option so a future tuning pass is a one-line change.
 */
export interface EventForwarderOptions {
  readonly eventsUrl: string;
  readonly keyReader: InternalKeyReader;
  readonly httpFetch: ForwarderFetch;
  readonly timeZoneLookup?: TimeZoneLookup;
  readonly requestTimeoutMs?: number;
}

/**
 * Error raised when the achievements worker returned a non-2xx
 * response that the caller must not retry. Lambda handler catches
 * this specifically and completes the invocation as "success" so
 * EventBridge does not re-send.
 */
export class NonRetryableWorkerError extends Error {
  public constructor(status: number, statusText: string) {
    super(`achievements worker returned ${status} ${statusText}`);
    this.name = 'NonRetryableWorkerError';
  }
}

/**
 * Forwards one EventBridge event to the achievements Cloudflare
 * Worker. Lives in its own class so the Lambda entrypoint is a thin
 * wrapper that only glues together the SSM client, fetch, and env
 * vars.
 *
 * Retry policy:
 *
 *  - Network error, timeout, or 5xx response: throws. The Lambda
 *    handler propagates, EventBridge retries up to the rule's
 *    configured attempts.
 *  - 4xx response: logs the status and body length and returns
 *    without throwing (wrapped in {@link NonRetryableWorkerError} so
 *    the handler can catch it specifically). EventBridge does not
 *    retry.
 *  - 2xx or 3xx response: silent success.
 *
 * The achievements worker already dedupes by `eventId`, so retries
 * are safe.
 */
export class EventForwarder {
  private static readonly DEFAULT_TIMEOUT_MS = 2000;

  private readonly eventsUrl: string;
  private readonly keyReader: InternalKeyReader;
  private readonly httpFetch: ForwarderFetch;
  private readonly timeZoneLookup: TimeZoneLookup | null;
  private readonly requestTimeoutMs: number;

  public constructor(options: EventForwarderOptions) {
    this.eventsUrl = options.eventsUrl;
    this.keyReader = options.keyReader;
    this.httpFetch = options.httpFetch;
    this.timeZoneLookup = options.timeZoneLookup ?? null;
    this.requestTimeoutMs = options.requestTimeoutMs ?? EventForwarder.DEFAULT_TIMEOUT_MS;
  }

  /**
   * True when the given detail-type is one the forwarder knows how
   * to pass along. Exposed so the Lambda entry can skip unsupported
   * events before building the fetch request.
   */
  public static accepts(detailType: string): boolean {
    return FORWARDABLE_DETAIL_TYPES.has(detailType);
  }

  public async forward(event: ForwardableEvent): Promise<void> {
    if (!EventForwarder.accepts(event.detailType)) {
      return;
    }
    const key = await this.keyReader.read();
    const detail = await this.decorateDetail(event);
    const body = JSON.stringify({ detailType: event.detailType, detail });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    let response: { status: number; statusText: string };
    try {
      response = await this.httpFetch(this.eventsUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-events-key': key,
        },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 500) {
      throw new Error(
        `achievements worker 5xx: ${response.status} ${response.statusText}; event ${event.detailType}`
      );
    }
    if (response.status >= 400) {
      // Log without the request body (may contain user data) and
      // without the key.
      console.error(
        JSON.stringify({
          level: 'error',
          service: 'achievements-forwarder',
          message: 'non-retryable worker response',
          detailType: event.detailType,
          status: response.status,
          statusText: response.statusText,
        })
      );
      throw new NonRetryableWorkerError(response.status, response.statusText);
    }
  }

  /**
   * For `workout.logged.v1`, call the progress service's internal
   * route and tack the returned IANA zone onto the detail as a
   * `timeZone` field. The on-bus schema stays unchanged; the Worker
   * reads the extra attribute out of band and falls back to UTC if
   * it is missing or invalid.
   *
   * A lookup failure returns the detail unmodified: the forwarder
   * MUST pass the event along even if progress is unreachable.
   */
  private async decorateDetail(event: ForwardableEvent): Promise<unknown> {
    if (event.detailType !== 'workout.logged.v1' || this.timeZoneLookup === null) {
      return event.detail;
    }
    if (typeof event.detail !== 'object' || event.detail === null) {
      return event.detail;
    }
    const userId = (event.detail as Record<string, unknown>)['userId'];
    if (typeof userId !== 'string' || userId.length === 0) {
      return event.detail;
    }
    try {
      const zone = await this.timeZoneLookup.lookup(userId);
      if (zone === null) {
        return event.detail;
      }
      return { ...(event.detail as Record<string, unknown>), timeZone: zone };
    } catch {
      return event.detail;
    }
  }
}
