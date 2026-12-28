import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyHandlerV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';

import { GetSettingsHandler } from '../handlers/GetSettingsHandler.js';
import { LambdaRuntime } from './LambdaRuntime.js';

export const handler: APIGatewayProxyHandlerV2 = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyStructuredResultV2> => {
  return LambdaRuntime.handleHttp(event, async (runtime) => {
    const next = new GetSettingsHandler(runtime.service, runtime.verifier);
    return next.handle(event);
  });
};
