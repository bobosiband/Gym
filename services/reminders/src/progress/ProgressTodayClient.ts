import type { ProgressApi } from '@gym/contracts';
import { getProgressTodayResponseSchema } from '@gym/contracts/api/progress';
import type { AwsCredentialIdentityProvider } from '@smithy/types';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';

import { NodeSha256 } from './NodeSha256.js';

/**
 * Port for the "give me this user's today-slice" call. Implementation
 * speaks to the progress service's IAM-gated internal route and is
 * injected into {@link RemindersService} so tests can swap it for an
 * in-memory fake.
 */
export interface ProgressTodayPort {
  fetchToday(userId: string): Promise<ProgressApi.ProgressToday>;
}

/**
 * Error thrown when the progress route is unreachable or returns
 * something the schema does not recognise. The service treats this
 * as "progress unknown" and keeps the slot claim for the next tick.
 */
export class ProgressUnreachableError extends Error {
  public constructor(cause: string) {
    super(cause);
    this.name = 'ProgressUnreachableError';
  }
}

/**
 * Production adapter for {@link ProgressTodayPort}. Signs the request
 * to `GET /internal/progress/today/{userId}` with SigV4 so API
 * Gateway's AWS_IAM authorizer admits only Lambdas whose execution
 * role has `execute-api:Invoke` on the route. The reminders Lambda
 * has that grant; no other principal does.
 */
export class HttpProgressTodayClient implements ProgressTodayPort {
  public constructor(
    private readonly baseUrl: string,
    private readonly region: string,
    private readonly credentials: AwsCredentialIdentityProvider
  ) {}

  public async fetchToday(userId: string): Promise<ProgressApi.ProgressToday> {
    const url = new URL(`${this.baseUrl}/internal/progress/today/${encodeURIComponent(userId)}`);
    const requestOptions: ConstructorParameters<typeof HttpRequest>[0] = {
      protocol: url.protocol,
      hostname: url.hostname,
      method: 'GET',
      path: url.pathname,
      headers: {
        host: url.hostname,
        accept: 'application/json',
      },
    };
    if (url.port !== '') {
      requestOptions.port = Number(url.port);
    }
    const request = new HttpRequest(requestOptions);
    const signer = new SignatureV4({
      service: 'execute-api',
      region: this.region,
      credentials: this.credentials,
      sha256: NodeSha256,
    });
    const signed = await signer.sign(request);
    const init: RequestInit = {
      method: signed.method,
      headers: Object.entries(signed.headers).reduce<Record<string, string>>((acc, [k, v]) => {
        acc[k] = Array.isArray(v) ? v.join(',') : v;
        return acc;
      }, {}),
    };
    let response: Response;
    try {
      response = await fetch(url.toString(), init);
    } catch (err) {
      throw new ProgressUnreachableError(err instanceof Error ? err.message : 'network error');
    }
    if (!response.ok) {
      throw new ProgressUnreachableError(`progress returned ${response.status}`);
    }
    const bodyText = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      throw new ProgressUnreachableError('progress returned non-JSON body');
    }
    const result = getProgressTodayResponseSchema.safeParse(parsed);
    if (!result.success) {
      throw new ProgressUnreachableError('progress returned an unexpected shape');
    }
    return result.data.today;
  }
}
