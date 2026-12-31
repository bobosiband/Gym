import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiResponder } from '../http/ApiResponder.js';

export class HealthHandler {
  private constructor() {
    // utility class; never instantiated
  }

  public static respond(): APIGatewayProxyStructuredResultV2 {
    return ApiResponder.respond(200, { status: 'ok', timestamp: new Date().toISOString() });
  }
}
