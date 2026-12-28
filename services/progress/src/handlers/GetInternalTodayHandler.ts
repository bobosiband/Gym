import type { ProgressApi } from '@gym/contracts';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import type { ProgressService } from '../progress/ProgressService.js';
import { ProgressServiceError } from '../progress/ProgressServiceErrors.js';
import { HandlerBase } from './HandlerBase.js';

const USER_ID_PATTERN = /^[A-Za-z0-9_\-]{1,128}$/;

/**
 * Handler for `GET /internal/progress/today/{userId}`.
 *
 * Mirror of {@link GetTodayHandler} with no JWT: the route is gated
 * by API Gateway IAM auth so only Lambdas whose execution role has
 * `execute-api:Invoke` on the route can reach it. Shares the same
 * {@link ProgressService.getToday} method so the two routes can
 * never diverge.
 */
export class GetInternalTodayHandler {
  public constructor(private readonly service: ProgressService) {}

  public async handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const userId = event.pathParameters?.['userId']?.trim() ?? '';
    if (userId.length === 0 || !USER_ID_PATTERN.test(userId)) {
      return ApiErrors.badRequest('invalid userId');
    }
    try {
      const today = await this.service.getToday(userId);
      const body: ProgressApi.GetProgressTodayResponse = { today };
      return ApiResponder.respond(200, body);
    } catch (err) {
      if (err instanceof ProgressServiceError) {
        return HandlerBase.mapServiceError(err);
      }
      return ApiErrors.internal();
    }
  }
}
