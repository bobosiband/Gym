import type { APIGatewayProxyHandlerV2 } from 'aws-lambda';

import { HealthHandler } from '../handlers/HealthHandler.js';

export const handler: APIGatewayProxyHandlerV2 = async () => {
  return HealthHandler.respond();
};
