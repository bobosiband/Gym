import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyHandlerV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';

import { UnsubscribeHandler } from '../handlers/UnsubscribeHandler.js';
import { ApiErrors } from '../http/ApiErrors.js';
import { LambdaRuntime } from './LambdaRuntime.js';

export const handler: APIGatewayProxyHandlerV2 = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyStructuredResultV2> => {
  return LambdaRuntime.handleHttp(event, async (runtime) => {
    const next = new UnsubscribeHandler(runtime.service);
    const method = event.requestContext.http.method.toUpperCase();
    if (method === 'GET') {
      return next.handleGet(event);
    }
    if (method === 'POST') {
      return next.handlePost(event);
    }
    return ApiErrors.methodNotAllowed();
  });
};
