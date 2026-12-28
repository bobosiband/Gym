/**
 * Runtime configuration loaded at cold start from SSM.
 *
 *  - `jwksUrl`, `jwtIssuer`, `jwtAudience`: shared auth-service
 *    parameters at `/gym/auth/public/*`.
 *  - `smtpHost`, `smtpPort`, `smtpUser`, `smtpPass`: Gmail SMTP
 *    creds the service shares with `services/auth`. Read-only;
 *    the reminders Lambda has no permission to write them.
 *  - `signingKey`: random SecureString at
 *    `${SSM_PARAM_PREFIX}internal/signing-key`. Used by
 *    {@link SignedTokens} for both unsubscribe and countdown.
 *  - `openAppUrl`: the public Vercel URL users land on when they
 *    click a reminder's CTA. Published once by the web deploy.
 */
export interface RemindersConfig {
  readonly jwksUrl: string;
  readonly jwtIssuer: string;
  readonly jwtAudience: string;
  readonly authPublicApiUrl: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpUser: string;
  readonly smtpPass: string;
  readonly signingKey: string;
  readonly openAppUrl: string;
}
