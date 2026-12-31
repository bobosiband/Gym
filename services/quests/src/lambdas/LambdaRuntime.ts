import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { EnvReader } from '../Env.js';
import { ApiErrors } from '../http/ApiErrors.js';
import { QuestsRuntimeFactory, type QuestsRuntime } from '../service/QuestsRuntimeFactory.js';

export class LambdaRuntime {
  private static runtimePromise: Promise<QuestsRuntime> | null = null;

  private constructor() {
    // utility class; never instantiated
  }

  public static async getRuntime(): Promise<QuestsRuntime> {
    if (LambdaRuntime.runtimePromise === null) {
      LambdaRuntime.runtimePromise = QuestsRuntimeFactory.build(EnvReader.readFromProcess());
    }
    return LambdaRuntime.runtimePromise;
  }

  public static async handleHttp(
    event: APIGatewayProxyEventV2,
    handler: (runtime: QuestsRuntime) => Promise<APIGatewayProxyStructuredResultV2>
  ): Promise<APIGatewayProxyStructuredResultV2> {
    void event;
    try {
      const runtime = await LambdaRuntime.getRuntime();
      return await handler(runtime);
    } catch (err) {
      console.error('quests: unhandled handler error', err);
      return ApiErrors.internal();
    }
  }
}
