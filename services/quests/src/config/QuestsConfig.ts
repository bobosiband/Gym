export interface QuestsConfig {
  readonly jwksUrl: string;
  readonly jwtIssuer: string;
  readonly jwtAudience: string;
  readonly allowedOrigins: readonly string[];
}
