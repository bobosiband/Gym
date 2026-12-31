import type { QuestsApi } from '@gym/contracts';
import { putPositionRequestSchema } from '@gym/contracts/api/quests';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import type { QuestsService } from '../service/QuestsService.js';
import { QuestsServiceError } from '../service/QuestsService.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { HandlerBase } from './HandlerBase.js';

export class PutPositionHandler {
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
    const parsed = HandlerBase.parseBodyOrFail(event, putPositionRequestSchema);
    if (!parsed.ok) {
      return parsed.response;
    }
    try {
      const me = await this.service.setPosition(userId, parsed.value);
      const body: QuestsApi.PutPositionResponse = { me };
      return ApiResponder.respond(200, body);
    } catch (err) {
      if (err instanceof QuestsServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
