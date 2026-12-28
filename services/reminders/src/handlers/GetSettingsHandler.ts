import type { RemindersApi } from '@gym/contracts';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import { RemindersService, RemindersServiceError } from '../reminders/RemindersService.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { HandlerBase } from './HandlerBase.js';

/**
 * Handler for `GET /reminders/settings`. Verifies the bearer JWT
 * and returns the caller's current preferences.
 */
export class GetSettingsHandler {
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
    try {
      const settings = await this.service.getSettings(userId);
      const body: RemindersApi.GetRemindersSettingsResponse = { settings };
      return ApiResponder.respond(200, body);
    } catch (err) {
      if (err instanceof RemindersServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
