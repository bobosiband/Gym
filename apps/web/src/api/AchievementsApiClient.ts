import type { AchievementsApi } from '@gym/contracts';

import type { FetchHttpClient } from './FetchHttpClient.js';

/**
 * Typed HTTP client for `services/achievements`.
 *
 * Only the two GET routes are exposed to the browser today; the
 * internal `/events` webhook is never called from the client.
 */
export class AchievementsApiClient {
  private readonly http: FetchHttpClient;
  private readonly baseUrl: string;

  public constructor(http: FetchHttpClient, baseUrl: string) {
    this.http = http;
    this.baseUrl = baseUrl;
  }

  /** `GET /achievements`. Returns the signed-in user's unlocked badges. */
  public async list(accessToken: string): Promise<AchievementsApi.ListAchievementsResponse> {
    return this.http.request<AchievementsApi.ListAchievementsResponse>({
      method: 'GET',
      url: `${this.baseUrl}/achievements`,
      bearerToken: accessToken,
    });
  }

  /** `GET /achievements/catalogue`. Public; lists every badge and its threshold. */
  public async catalogue(): Promise<AchievementsApi.GetBadgeCatalogueResponse> {
    return this.http.request<AchievementsApi.GetBadgeCatalogueResponse>({
      method: 'GET',
      url: `${this.baseUrl}/achievements/catalogue`,
    });
  }
}
