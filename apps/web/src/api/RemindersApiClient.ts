import type { RemindersApi } from '@gym/contracts';

import type { FetchHttpClient } from './FetchHttpClient.js';

/**
 * Typed HTTP client for `services/reminders`.
 *
 * Mirrors the endpoints documented in `services/reminders/README.md`.
 * Only the authenticated settings routes are called from the web
 * app; the unsubscribe and countdown routes serve email clients
 * directly and have no browser-side consumer.
 */
export class RemindersApiClient {
  private readonly http: FetchHttpClient;
  private readonly baseUrl: string;

  public constructor(http: FetchHttpClient, baseUrl: string) {
    this.http = http;
    this.baseUrl = baseUrl;
  }

  /** `GET /reminders/settings`. */
  public async getSettings(
    accessToken: string
  ): Promise<RemindersApi.GetRemindersSettingsResponse> {
    return this.http.request<RemindersApi.GetRemindersSettingsResponse>({
      method: 'GET',
      url: `${this.baseUrl}/reminders/settings`,
      bearerToken: accessToken,
    });
  }

  /**
   * `PUT /reminders/settings`. The browser's IANA zone is forwarded
   * via the `X-Time-Zone` header; the body carries only the user's
   * preferences.
   */
  public async putSettings(
    accessToken: string,
    settings: RemindersApi.RemindersSettings,
    timeZone: string
  ): Promise<RemindersApi.PutRemindersSettingsResponse> {
    return this.http.request<RemindersApi.PutRemindersSettingsResponse>({
      method: 'PUT',
      url: `${this.baseUrl}/reminders/settings`,
      body: settings,
      bearerToken: accessToken,
      headers: { 'x-time-zone': timeZone },
    });
  }
}
