import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import type { QuestsService } from '../service/QuestsService.js';
import { QuestsServiceError } from '../service/QuestsService.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { HandlerBase } from './HandlerBase.js';

/**
 * Handler for `GET /quests/lines`. Lists every quest line the
 * service knows about. JWT-auth: the client is the caller's web
 * app and we require a signed-in user even though the response is
 * not user-specific.
 */
export class GetLinesHandler {
  public constructor(
    private readonly service: QuestsService,
    private readonly verifier: JwtVerifier
  ) {}

  public async handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const bearer = HandlerBase.readBearerToken(event);
    if (bearer === null) {
      return ApiErrors.unauthorized('invalid credentials');
    }
    try {
      await this.verifier.verify(bearer);
    } catch {
      return ApiErrors.unauthorized('invalid credentials');
    }
    try {
      const body = await this.service.getLines();
      return ApiResponder.respond(200, body);
    } catch (err) {
      if (err instanceof QuestsServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
