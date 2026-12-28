import type { RemindersApi } from '@gym/contracts';
import { putRemindersSettingsRequestSchema } from '@gym/contracts/api/reminders';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import { RemindersService, RemindersServiceError } from '../reminders/RemindersService.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { HandlerBase } from './HandlerBase.js';

const DEFAULT_TIME_ZONE = 'UTC';

/**
 * Handler for `PUT /reminders/settings`.
 *
 * The browser sends its IANA zone in the `X-Time-Zone` header
 * because the body schema only carries user intent (the master
 * switch and the three per-slot booleans). Missing header defaults
 * to UTC, matching the progress service's behaviour. A separate
 * `PUT /progress/timezone` call still owns the user's canonical
 * zone; this handler only writes it into the reminders row so the
 * scheduler can make decisions without an extra cross-service hop
 * on every tick.
 */
export class PutSettingsHandler {
  public constructor(
    private readonly service: RemindersService,
    private readonly verifier: JwtVerifier
  ) {}

  public async handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const bearer = HandlerBase.readBearerToken(event);
    if (bearer === null) {
      return ApiErrors.unauthorized('invalid credentials');
    }
    let userId: string;
    try {
      const claims = await this.verifier.verify(bearer);
      userId = claims.sub;
    } catch {
      return ApiErrors.unauthorized('invalid credentials');
    }
    const parsed = HandlerBase.parseBodyOrFail(event, putRemindersSettingsRequestSchema);
    if (!parsed.ok) {
      return parsed.response;
    }
    const timeZone = HandlerBase.readTimeZoneHeader(event) ?? DEFAULT_TIME_ZONE;
    try {
      const settings = await this.service.setSettings(userId, bearer, parsed.value, timeZone);
      const body: RemindersApi.PutRemindersSettingsResponse = { settings };
      return ApiResponder.respond(200, body);
    } catch (err) {
      if (err instanceof RemindersServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
