/**
 * Lambda runtime environment contract for `@gym/reminders`.
 *
 * The CDK stack in `infra/reminders/lib/RemindersStack.ts` is the
 * authoritative source of these variable names. Every Lambda in the
 * service reads this object at cold start and never again.
 *
 *  - `REMINDERS_TABLE_NAME`: DynamoDB table holding per-user
 *    settings, the slot claims (`CLAIM#<localDate>#<slot>` rows),
 *    the daily cap counter row, and the `nextDueAt` GSI-indexed
 *    state rows that the 15-minute tick queries.
 *  - `PROGRESS_INTERNAL_API_URL`: base URL of the progress API
 *    (`https://<apiid>.execute-api.<region>.amazonaws.com`). The
 *    Lambda appends `/internal/progress/today/{userId}` and signs
 *    the request with SigV4 using its own IAM role.
 *  - `AUTH_PUBLIC_API_URL`: base URL of the auth API. Used when a
 *    user flips reminders on so the service can call
 *    `GET /auth/me` with that user's token and store the verified
 *    email.
 *  - `UNSUBSCRIBE_BASE_URL`: public base URL for reminder links.
 *    Equals the reminders API URL in production; pulled out as a
 *    separate variable so staging rigs can override it.
 *  - `COUNTDOWN_BASE_URL`: public base URL for the countdown GIF.
 *    Same shape rationale as `UNSUBSCRIBE_BASE_URL`.
 *  - `SSM_PARAM_PREFIX`: prefix under which the Lambda reads the
 *    signing key, the SMTP creds (shared with auth) and the from
 *    address. Trailing slash required.
 *  - `FROM_EMAIL`: outbound address every reminder is sent from.
 *    Validated at synth time so an empty value cannot ship.
 *  - `DAILY_EMAIL_CAP`: integer. The service refuses to send once
 *    the day's counter reaches this.
 */
export interface Env {
  readonly AWS_REGION: string;
  readonly REMINDERS_TABLE_NAME: string;
  readonly PROGRESS_INTERNAL_API_URL: string;
  readonly UNSUBSCRIBE_BASE_URL: string;
  readonly COUNTDOWN_BASE_URL: string;
  readonly SSM_PARAM_PREFIX: string;
  readonly FROM_EMAIL: string;
  readonly DAILY_EMAIL_CAP: number;
}

export class EnvReader {
  private constructor() {
    // utility class; never instantiated
  }

  public static readFromProcess(): Env {
    return {
      AWS_REGION: EnvReader.required('AWS_REGION'),
      REMINDERS_TABLE_NAME: EnvReader.required('REMINDERS_TABLE_NAME'),
      PROGRESS_INTERNAL_API_URL: EnvReader.required('PROGRESS_INTERNAL_API_URL'),
      UNSUBSCRIBE_BASE_URL: EnvReader.required('UNSUBSCRIBE_BASE_URL'),
      COUNTDOWN_BASE_URL: EnvReader.required('COUNTDOWN_BASE_URL'),
      SSM_PARAM_PREFIX: EnvReader.required('SSM_PARAM_PREFIX'),
      FROM_EMAIL: EnvReader.required('FROM_EMAIL'),
      DAILY_EMAIL_CAP: EnvReader.requiredInt('DAILY_EMAIL_CAP'),
    };
  }

  private static required(name: string): string {
    const value = process.env[name];
    if (value === undefined || value.length === 0) {
      throw new Error(`Env: missing required variable ${name}`);
    }
    return value;
  }

  private static requiredInt(name: string): number {
    const raw = EnvReader.required(name);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`Env: ${name} must be a positive integer, got ${raw}`);
    }
    return parsed;
  }
}
