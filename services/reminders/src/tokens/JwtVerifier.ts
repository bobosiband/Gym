export interface AccessTokenClaims {
  readonly iss: string;
  readonly aud: string;
  readonly sub: string;
  readonly iat: number;
  readonly exp: number;
}

export interface JwtVerifier {
  verify(token: string): Promise<AccessTokenClaims>;
}
