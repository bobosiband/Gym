import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

export class ApiResponder {
  private constructor() {
    // utility class; never instantiated
  }

  public static respond(
    statusCode: number,
    body: unknown,
    headers: Record<string, string> = {}
  ): APIGatewayProxyStructuredResultV2 {
    return {
      statusCode,
      headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
      body: JSON.stringify(body),
    };
  }
}
