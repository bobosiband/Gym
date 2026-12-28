import { GetParametersCommand, type SSMClient } from '@aws-sdk/client-ssm';

import type { RemindersConfig } from './RemindersConfig.js';

const AUTH_JWKS = '/gym/auth/public/jwks-url';
const AUTH_ISSUER = '/gym/auth/public/issuer';
const AUTH_AUDIENCE = '/gym/auth/public/audience';
const AUTH_SMTP_HOST = '/gym/auth/smtp/host';
const AUTH_SMTP_PORT = '/gym/auth/smtp/port';
const AUTH_SMTP_USER = '/gym/auth/smtp/user';
const AUTH_SMTP_PASS = '/gym/auth/smtp/pass';

/**
 * Load {@link RemindersConfig} from SSM at cold start.
 *
 * Reads the public JWKS parameters (`/gym/auth/public/*`), the
 * Gmail SMTP credentials the auth service already owns
 * (`/gym/auth/smtp/*`), the signing key the reminders service owns
 * (`${prefix}internal/signing-key`), and the open-app URL
 * (`${prefix}public/open-app-url`). All reads are batched into a
 * single `GetParameters` call to save a few hundred ms of cold start
 * latency.
 */
export class SsmConfigLoader {
  private readonly paramPrefix: string;

  public constructor(
    private readonly ssm: SSMClient,
    paramPrefix: string
  ) {
    this.paramPrefix = paramPrefix.endsWith('/') ? paramPrefix.slice(0, -1) : paramPrefix;
  }

  public async load(): Promise<RemindersConfig> {
    const signingKey = `${this.paramPrefix}/internal/signing-key`;
    const openAppUrl = `${this.paramPrefix}/public/open-app-url`;
    const names = [
      AUTH_JWKS,
      AUTH_ISSUER,
      AUTH_AUDIENCE,
      AUTH_SMTP_HOST,
      AUTH_SMTP_PORT,
      AUTH_SMTP_USER,
      AUTH_SMTP_PASS,
      signingKey,
      openAppUrl,
    ];
    const response = await this.ssm.send(
      new GetParametersCommand({ Names: names, WithDecryption: true })
    );
    const resolved = new Map<string, string>();
    for (const param of response.Parameters ?? []) {
      if (param.Name !== undefined && param.Value !== undefined) {
        resolved.set(param.Name, param.Value);
      }
    }
    const missing = names.filter((name) => !resolved.has(name));
    if (missing.length > 0) {
      throw new Error(`SsmConfigLoader: missing parameters ${missing.join(', ')}`);
    }
    const portRaw = resolved.get(AUTH_SMTP_PORT) ?? '';
    const port = Number.parseInt(portRaw, 10);
    if (!Number.isFinite(port) || port <= 0) {
      throw new Error(`SsmConfigLoader: invalid SMTP port ${portRaw}`);
    }
    const jwksUrlValue = resolved.get(AUTH_JWKS) ?? '';
    return {
      jwksUrl: jwksUrlValue,
      jwtIssuer: resolved.get(AUTH_ISSUER) ?? '',
      jwtAudience: resolved.get(AUTH_AUDIENCE) ?? '',
      authPublicApiUrl: SsmConfigLoader.deriveAuthBase(jwksUrlValue),
      smtpHost: resolved.get(AUTH_SMTP_HOST) ?? '',
      smtpPort: port,
      smtpUser: resolved.get(AUTH_SMTP_USER) ?? '',
      smtpPass: resolved.get(AUTH_SMTP_PASS) ?? '',
      signingKey: resolved.get(signingKey) ?? '',
      openAppUrl: resolved.get(openAppUrl) ?? '',
    };
  }

  /**
   * Derive the auth API base URL from the JWKS URL. The auth stack
   * publishes the JWKS URL as `${apiEndpoint}/.well-known/jwks.json`;
   * trimming that suffix recovers the API base without the auth
   * stack needing to publish it separately.
   */
  private static deriveAuthBase(jwksUrl: string): string {
    const suffix = '/.well-known/jwks.json';
    if (jwksUrl.endsWith(suffix)) {
      return jwksUrl.slice(0, jwksUrl.length - suffix.length);
    }
    return jwksUrl;
  }
}
