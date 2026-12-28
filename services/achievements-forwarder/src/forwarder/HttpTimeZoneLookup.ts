import type { AwsCredentialIdentityProvider } from '@smithy/types';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';

import { NodeSha256 } from './NodeSha256.js';
import type { TimeZoneLookup } from './TimeZoneLookup.js';

/**
 * Minimal fetch-like interface used by {@link HttpTimeZoneLookup}.
 * Mirrors the real `fetch` signature so tests inject a stub without
 * a dependency on Node's global fetch.
 */
export type LookupFetch = (
  input: string,
  init: {
    readonly method: 'GET';
    readonly headers: Record<string, string>;
    readonly signal: AbortSignal;
  }
) => Promise<{ readonly ok: boolean; readonly status: number; text(): Promise<string> }>;

export interface HttpTimeZoneLookupOptions {
  readonly progressApiUrl: string;
  readonly region: string;
  readonly credentials: AwsCredentialIdentityProvider;
  readonly httpFetch: LookupFetch;
  readonly requestTimeoutMs?: number;
}

/**
 * Production {@link TimeZoneLookup} that signs a SigV4 GET to the
 * progress service's IAM-gated `/internal/progress/today/{userId}`
 * route. The forwarder's execution role has
 * `execute-api:Invoke` on exactly that route (granted by
 * `infra/achievements-forwarder`); no other principal does.
 *
 * Any failure (non-2xx, timeout, network drop, malformed body)
 * returns `null`: a missing timeZone must never stop the event
 * being forwarded. The achievements Worker falls back to UTC.
 */
export class HttpTimeZoneLookup implements TimeZoneLookup {
  private static readonly DEFAULT_TIMEOUT_MS = 2000;

  private readonly progressApiUrl: string;
  private readonly region: string;
  private readonly credentials: AwsCredentialIdentityProvider;
  private readonly httpFetch: LookupFetch;
  private readonly requestTimeoutMs: number;

  public constructor(options: HttpTimeZoneLookupOptions) {
    this.progressApiUrl = options.progressApiUrl.endsWith('/')
      ? options.progressApiUrl.slice(0, -1)
      : options.progressApiUrl;
    this.region = options.region;
    this.credentials = options.credentials;
    this.httpFetch = options.httpFetch;
    this.requestTimeoutMs = options.requestTimeoutMs ?? HttpTimeZoneLookup.DEFAULT_TIMEOUT_MS;
  }

  public async lookup(userId: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_\-]{1,128}$/.test(userId)) {
      return null;
    }
    const url = new URL(
      `${this.progressApiUrl}/internal/progress/today/${encodeURIComponent(userId)}`
    );
    const requestOptions: ConstructorParameters<typeof HttpRequest>[0] = {
      protocol: url.protocol,
      hostname: url.hostname,
      method: 'GET',
      path: url.pathname,
      headers: {
        host: url.hostname,
        accept: 'application/json',
      },
    };
    if (url.port !== '') {
      requestOptions.port = Number(url.port);
    }
    const request = new HttpRequest(requestOptions);
    const signer = new SignatureV4({
      service: 'execute-api',
      region: this.region,
      credentials: this.credentials,
      sha256: NodeSha256,
    });
    const signed = await signer.sign(request);
    const headers = HttpTimeZoneLookup.toRecord(signed.headers);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await this.httpFetch(url.toString(), {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!response.ok) {
        return null;
      }
      const raw = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return null;
      }
      if (typeof parsed !== 'object' || parsed === null) {
        return null;
      }
      const today = (parsed as { today?: unknown }).today;
      if (typeof today !== 'object' || today === null) {
        return null;
      }
      const zone = (today as { timeZone?: unknown }).timeZone;
      return typeof zone === 'string' && zone.length > 0 && zone.length <= 64 ? zone : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private static toRecord(
    headers: Record<string, string | string[] | undefined>
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (Array.isArray(v)) {
        out[k] = v.join(',');
      } else if (typeof v === 'string') {
        out[k] = v;
      }
    }
    return out;
  }
}
