import type { ProgressApi } from '@gym/contracts';

import type { FetchHttpClient } from './FetchHttpClient.js';

/**
 * Typed HTTP client for `services/progress`.
 *
 * Mirrors the endpoints documented in `services/progress/README.md`.
 * The client does not refresh the bearer token on 401; the calling
 * screen opts into retry-on-401 by wrapping the call in
 * {@link AuthorizedRequest.run} just like the logging client. Keeping
 * the retry out of here means a stale token on the catalogue cannot
 * accidentally refresh an auth session while a progress poll is in
 * flight.
 */
export class ProgressApiClient {
  private readonly http: FetchHttpClient;
  private readonly baseUrl: string;

  public constructor(http: FetchHttpClient, baseUrl: string) {
    this.http = http;
    this.baseUrl = baseUrl;
  }

  /** `GET /progress`. Returns the signed-in user's state. */
  public async getProgress(accessToken: string): Promise<ProgressApi.GetProgressResponse> {
    return this.http.request<ProgressApi.GetProgressResponse>({
      method: 'GET',
      url: `${this.baseUrl}/progress`,
      bearerToken: accessToken,
    });
  }

  /** `GET /progress/today`. Returns today's reps, target and streak. */
  public async getToday(accessToken: string): Promise<ProgressApi.GetProgressTodayResponse> {
    return this.http.request<ProgressApi.GetProgressTodayResponse>({
      method: 'GET',
      url: `${this.baseUrl}/progress/today`,
      bearerToken: accessToken,
    });
  }

  /** `PUT /progress/timezone`. Updates the user's IANA time zone. */
  public async setTimeZone(
    accessToken: string,
    timeZone: string
  ): Promise<ProgressApi.SetTimeZoneResponse> {
    const body: ProgressApi.SetTimeZoneRequest = { timeZone };
    return this.http.request<ProgressApi.SetTimeZoneResponse>({
      method: 'PUT',
      url: `${this.baseUrl}/progress/timezone`,
      body,
      bearerToken: accessToken,
    });
  }

  /** `POST /progress/daily-target`. Sets (or replaces) the user's target. */
  public async setDailyTarget(
    accessToken: string,
    request: ProgressApi.SetDailyTargetRequest
  ): Promise<ProgressApi.SetDailyTargetResponse> {
    return this.http.request<ProgressApi.SetDailyTargetResponse>({
      method: 'POST',
      url: `${this.baseUrl}/progress/daily-target`,
      body: request,
      bearerToken: accessToken,
    });
  }
}
