/**
 * Minimum shape of the `GET /auth/me` response the reminders service
 * cares about. Mirrors `AuthApi.MeResponse` but kept small and
 * stable so a later auth schema widening does not drag us along.
 */
export interface VerifiedEmailResult {
  readonly email: string;
  readonly emailVerified: boolean;
}

/**
 * Port for "give me this user's verified email". The service calls
 * it exactly when a user flips reminders on; it never trusts the
 * browser to supply an address.
 */
export interface AuthMePort {
  fetchVerifiedEmail(accessToken: string): Promise<VerifiedEmailResult | null>;
}

/**
 * Production adapter that hits the auth service's public
 * `GET /auth/me` route. The `accessToken` is the user's own bearer
 * token; the reminders Lambda forwards it unmodified.
 */
export class HttpAuthMeClient implements AuthMePort {
  public constructor(private readonly baseUrl: string) {}

  public async fetchVerifiedEmail(accessToken: string): Promise<VerifiedEmailResult | null> {
    const response = await fetch(`${this.baseUrl}/auth/me`, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
    });
    if (!response.ok) {
      return null;
    }
    const parsed = (await response.json()) as {
      readonly user?: { readonly email?: unknown; readonly emailVerified?: unknown };
    };
    const email = parsed.user?.email;
    const verified = parsed.user?.emailVerified;
    if (typeof email !== 'string' || typeof verified !== 'boolean') {
      return null;
    }
    return { email, emailVerified: verified };
  }
}
