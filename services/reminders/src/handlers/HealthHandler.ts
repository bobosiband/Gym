import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiResponder } from '../http/ApiResponder.js';

/**
 * Trivial `GET /health` endpoint. Matches the sibling services'
 * shape: a 200 with a timestamp so a load balancer or smoke test
 * can confirm the Lambda is wired without touching DynamoDB.
 */
export class HealthHandler {
  private constructor() {
    // utility class; never instantiated
  }

  public static respond(): APIGatewayProxyStructuredResultV2 {
    return ApiResponder.respond(200, { status: 'ok', timestamp: new Date().toISOString() });
  }
}
