/**
 * Lambda runtime environment contract. The CDK stack in
 * `infra/quests/lib/QuestsStack.ts` is the authoritative source.
 *
 *  - `QUESTS_TABLE_NAME`: DynamoDB table holding per-user quest
 *    state and the processed-event claims.
 *  - `PROGRESS_INTERNAL_API_URL`: base URL of the progress API; the
 *    quests Lambda appends `/internal/progress/today/{userId}` and
 *    signs with SigV4 to read the user's IANA zone.
 *  - `EVENT_BUS_NAME`: shared `gym-events` bus. The quests service
 *    publishes `quest.*.v1` events here.
 *  - `SSM_PARAM_PREFIX`: prefix under which the Lambdas read config.
 *    Trailing slash required.
 */
export interface Env {
  readonly AWS_REGION: string;
  readonly QUESTS_TABLE_NAME: string;
  readonly PROGRESS_INTERNAL_API_URL: string;
  readonly EVENT_BUS_NAME: string;
  readonly SSM_PARAM_PREFIX: string;
}

export class EnvReader {
  private constructor() {
    // utility class; never instantiated
  }

  public static readFromProcess(): Env {
    return {
      AWS_REGION: EnvReader.required('AWS_REGION'),
      QUESTS_TABLE_NAME: EnvReader.required('QUESTS_TABLE_NAME'),
      PROGRESS_INTERNAL_API_URL: EnvReader.required('PROGRESS_INTERNAL_API_URL'),
      EVENT_BUS_NAME: EnvReader.required('EVENT_BUS_NAME'),
      SSM_PARAM_PREFIX: EnvReader.required('SSM_PARAM_PREFIX'),
    };
  }

  private static required(name: string): string {
    const value = process.env[name];
    if (value === undefined || value.length === 0) {
      throw new Error(`Env: missing required variable ${name}`);
    }
    return value;
  }
}
