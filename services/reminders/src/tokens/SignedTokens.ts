import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Unsubscribe token payload. Signed and passed in the `token` query
 * parameter of `GET /reminders/unsubscribe` and
 * `POST /reminders/unsubscribe`.
 */
export interface UnsubscribeTokenPayload {
  readonly userId: string;
  readonly issuedAtMs: number;
}

/**
 * Countdown token payload. Signed and passed in the URL of the
 * last-call countdown GIF. The payload intentionally omits userId so
 * mail scanners that fetch the image do not reveal who received the
 * email.
 */
export interface CountdownTokenPayload {
  readonly endOfDayUtcMs: number;
  readonly issuedAtMs: number;
}

/**
 * HMAC-based signed-token factory. The signing key is the one random
 * SecureString created for this service; the two token kinds live in
 * separate namespaces so a copied unsubscribe token cannot be
 * replayed as a countdown fetch.
 */
export class SignedTokens {
  public static readonly UNSUBSCRIBE_NAMESPACE = 'unsub';
  public static readonly COUNTDOWN_NAMESPACE = 'count';

  public constructor(private readonly signingKey: string) {
    if (signingKey.length < 32) {
      throw new Error('SignedTokens: signingKey must be at least 32 characters');
    }
  }

  public signUnsubscribe(payload: UnsubscribeTokenPayload): string {
    return this.sign(SignedTokens.UNSUBSCRIBE_NAMESPACE, [
      payload.userId,
      payload.issuedAtMs.toString(),
    ]);
  }

  public verifyUnsubscribe(token: string): UnsubscribeTokenPayload | null {
    const parts = this.verify(SignedTokens.UNSUBSCRIBE_NAMESPACE, token, 2);
    if (parts === null) {
      return null;
    }
    const issuedAtMs = Number.parseInt(parts[1] ?? '', 10);
    if (!Number.isFinite(issuedAtMs)) {
      return null;
    }
    return { userId: parts[0] ?? '', issuedAtMs };
  }

  public signCountdown(payload: CountdownTokenPayload): string {
    return this.sign(SignedTokens.COUNTDOWN_NAMESPACE, [
      payload.endOfDayUtcMs.toString(),
      payload.issuedAtMs.toString(),
    ]);
  }

  public verifyCountdown(token: string): CountdownTokenPayload | null {
    const parts = this.verify(SignedTokens.COUNTDOWN_NAMESPACE, token, 2);
    if (parts === null) {
      return null;
    }
    const endOfDayUtcMs = Number.parseInt(parts[0] ?? '', 10);
    const issuedAtMs = Number.parseInt(parts[1] ?? '', 10);
    if (!Number.isFinite(endOfDayUtcMs) || !Number.isFinite(issuedAtMs)) {
      return null;
    }
    return { endOfDayUtcMs, issuedAtMs };
  }

  private sign(namespace: string, parts: readonly string[]): string {
    const body = `${namespace}.${parts.join('.')}`;
    const mac = createHmac('sha256', this.signingKey).update(body).digest('base64url');
    return `${body}.${mac}`;
  }

  private verify(namespace: string, token: string, expectedPartCount: number): string[] | null {
    const segments = token.split('.');
    if (segments.length !== expectedPartCount + 2) {
      return null;
    }
    const providedMac = segments[segments.length - 1] ?? '';
    const body = segments.slice(0, -1).join('.');
    if (segments[0] !== namespace) {
      return null;
    }
    const expected = createHmac('sha256', this.signingKey).update(body).digest('base64url');
    try {
      const a = Buffer.from(providedMac, 'base64url');
      const b = Buffer.from(expected, 'base64url');
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return null;
      }
    } catch {
      return null;
    }
    return segments.slice(1, -1);
  }
}
