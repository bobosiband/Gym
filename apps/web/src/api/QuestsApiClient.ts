import type { QuestsApi } from '@gym/contracts';

import type { FetchHttpClient } from './FetchHttpClient.js';

/**
 * Typed HTTP client for `services/quests`.
 *
 * Read side mirrors the service's two GET routes; the write side
 * exposes `setPosition` for picking a stage or grade. The browser
 * never calls the event consumer path.
 */
export class QuestsApiClient {
  private readonly http: FetchHttpClient;
  private readonly baseUrl: string;

  public constructor(http: FetchHttpClient, baseUrl: string) {
    this.http = http;
    this.baseUrl = baseUrl;
  }

  /** `GET /quests/lines`. Public; lists the catalogue. */
  public async getLines(): Promise<QuestsApi.GetQuestLinesResponse> {
    return this.http.request<QuestsApi.GetQuestLinesResponse>({
      method: 'GET',
      url: `${this.baseUrl}/quests/lines`,
    });
  }

  /** `GET /quests/me`. Returns the signed-in user's current position. */
  public async getMe(accessToken: string): Promise<QuestsApi.GetQuestMeResponse> {
    return this.http.request<QuestsApi.GetQuestMeResponse>({
      method: 'GET',
      url: `${this.baseUrl}/quests/me`,
      bearerToken: accessToken,
    });
  }

  /** `PUT /quests/me/position`. Moves the user to a new stage or grade. */
  public async setPosition(
    accessToken: string,
    request: QuestsApi.PutPositionRequest
  ): Promise<QuestsApi.PutPositionResponse> {
    return this.http.request<QuestsApi.PutPositionResponse>({
      method: 'PUT',
      url: `${this.baseUrl}/quests/me/position`,
      body: request,
      bearerToken: accessToken,
    });
  }

  /** `GET /quests/me/report-cards`. Lists the user's immutable stage certificates. */
  public async listReportCards(
    accessToken: string
  ): Promise<QuestsApi.ListReportCardsResponse> {
    return this.http.request<QuestsApi.ListReportCardsResponse>({
      method: 'GET',
      url: `${this.baseUrl}/quests/me/report-cards`,
      bearerToken: accessToken,
    });
  }
}
