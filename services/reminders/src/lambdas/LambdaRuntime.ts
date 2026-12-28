import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { EnvReader } from '../Env.js';
import { ApiErrors } from '../http/ApiErrors.js';
import {
  RemindersRuntimeFactory,
  type RemindersRuntime,
} from '../service/RemindersRuntimeFactory.js';

/**
 * Lambda-level shared runtime. Caches the heavy
 * {@link RemindersRuntime} across warm invocations and routes HTTP
 * handlers through a consistent error wrapper so a thrown exception
 * never leaks a stack trace.
 */
export class LambdaRuntime {
  private static runtimePromise: Promise<RemindersRuntime> | null = null;

  private constructor() {
    // utility class; never instantiated
  }

  public static async getRuntime(): Promise<RemindersRuntime> {
    if (LambdaRuntime.runtimePromise === null) {
      const env = EnvReader.readFromProcess();
      LambdaRuntime.runtimePromise = RemindersRuntimeFactory.build(env);
    }
    return LambdaRuntime.runtimePromise;
  }

  public static async handleHttp(
    event: APIGatewayProxyEventV2,
    handler: (runtime: RemindersRuntime) => Promise<APIGatewayProxyStructuredResultV2>
  ): Promise<APIGatewayProxyStructuredResultV2> {
    void event;
    try {
      const runtime = await LambdaRuntime.getRuntime();
      return await handler(runtime);
    } catch (err) {
      console.error('reminders: unhandled handler error', err);
      return ApiErrors.internal();
    }
  }
}
