import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { ZodSchema } from 'zod';

import { ApiErrors } from '../http/ApiErrors.js';
import { RemindersServiceError } from '../reminders/RemindersService.js';

const MAX_BODY_BYTES = 4 * 1024;

/**
 * Shared helpers used by every HTTP handler. Mirrors the shape of
 * `services/progress/src/handlers/HandlerBase.ts`.
 */
export class HandlerBase {
  private constructor() {
    // utility class; never instantiated
  }

  public static readBearerToken(event: APIGatewayProxyEventV2): string | null {
    const headers = event.headers ?? {};
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'authorization' && typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.toLowerCase().startsWith('bearer ')) {
          return trimmed.slice(7).trim();
        }
      }
    }
    return null;
  }

  public static readTimeZoneHeader(event: APIGatewayProxyEventV2): string | null {
    const headers = event.headers ?? {};
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'x-time-zone' && typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length > 0 && trimmed.length <= 64) {
          return trimmed;
        }
      }
    }
    return null;
  }

  public static parseBodyOrFail<T>(
    event: APIGatewayProxyEventV2,
    schema: ZodSchema<T>
  ): { ok: true; value: T } | { ok: false; response: APIGatewayProxyStructuredResultV2 } {
    const raw = event.body;
    if (raw === undefined || raw === null || raw.length === 0) {
      return { ok: false, response: ApiErrors.badRequest('request body required') };
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, response: ApiErrors.payloadTooLarge() };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, response: ApiErrors.badRequest('invalid JSON') };
    }
    const result = schema.safeParse(parsed);
    if (!result.success) {
      return {
        ok: false,
        response: ApiErrors.badRequest(result.error.issues[0]?.message ?? 'invalid body'),
      };
    }
    return { ok: true, value: result.data };
  }

  public static mapServiceError(err: RemindersServiceError): APIGatewayProxyStructuredResultV2 {
    switch (err.code) {
      case 'BAD_REQUEST':
        return ApiErrors.badRequest(err.message);
      case 'CONFLICT':
        return ApiErrors.conflict(err.message);
      case 'NOT_FOUND':
        return ApiErrors.notFound(err.message);
      default:
        return ApiErrors.internal();
    }
  }
}
