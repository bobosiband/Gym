import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import type { QuestsService } from '../service/QuestsService.js';
import { QuestsServiceError } from '../service/QuestsService.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { HandlerBase } from './HandlerBase.js';

/**
 * Handler for `GET /quests/me/report-cards`.
 *
 * Returns every immutable stage-completion record for the
 * authenticated user, in whatever order the repository returns
 * them (DynamoDB Query returns sort-key-ordered items, so by
 * stage id within a quest line).
 */
export class GetReportCardsHandler {
  public constructor(
    private readonly service: QuestsService,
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
      const response = await this.service.listReportCards(userId);
      return ApiResponder.respond(200, response);
    } catch (err) {
      if (err instanceof QuestsServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
