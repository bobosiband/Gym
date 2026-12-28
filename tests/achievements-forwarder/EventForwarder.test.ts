import { describe, expect, it, vi } from 'vitest';

import {
  EventForwarder,
  NonRetryableWorkerError,
  type ForwarderFetch,
  type InternalKeyReader,
} from '../../services/achievements-forwarder/src/forwarder/EventForwarder.js';

class StaticKeyReader implements InternalKeyReader {
  public constructor(private readonly key: string) {}
  public read(): Promise<string> {
    return Promise.resolve(this.key);
  }
}

function okFetch(): ForwarderFetch {
  return async () => ({ status: 204, statusText: 'No Content' });
}

function statusFetch(status: number, statusText: string): ForwarderFetch {
  return async () => ({ status, statusText });
}

describe('EventForwarder.accepts', () => {
  it('accepts the two supported detail-types', () => {
    expect(EventForwarder.accepts('workout.logged.v1')).toBe(true);
    expect(EventForwarder.accepts('progress.level_up.v1')).toBe(true);
  });

  it('rejects anything else', () => {
    expect(EventForwarder.accepts('user.registered.v1')).toBe(false);
    expect(EventForwarder.accepts('')).toBe(false);
  });
});

describe('EventForwarder.forward', () => {
  it('sends the envelope and header to the configured URL on a 2xx', async () => {
    const calls: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string;
    }> = [];
    const httpFetch: ForwarderFetch = async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      return { status: 204, statusText: 'No Content' };
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('secret-123'),
      httpFetch,
    });
    await forwarder.forward({
      detailType: 'workout.logged.v1',
      detail: { eventId: 'e-1', userId: 'u-1', workoutId: 'w-1' },
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('https://worker.example.com/events');
    expect(call!.method).toBe('POST');
    expect(call!.headers['content-type']).toBe('application/json');
    expect(call!.headers['x-internal-events-key']).toBe('secret-123');
    expect(JSON.parse(call!.body)).toEqual({
      detailType: 'workout.logged.v1',
      detail: { eventId: 'e-1', userId: 'u-1', workoutId: 'w-1' },
    });
  });

  it('forwards progress.level_up.v1 the same way', async () => {
    const seen: Array<string> = [];
    const httpFetch: ForwarderFetch = async (_url, init) => {
      seen.push(init.body);
      return { status: 204, statusText: 'No Content' };
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
    });
    await forwarder.forward({
      detailType: 'progress.level_up.v1',
      detail: { eventId: 'e', userId: 'u', newLevel: 2 },
    });
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]!)).toMatchObject({ detailType: 'progress.level_up.v1' });
  });

  it('is a no-op for unsupported detail-types', async () => {
    const httpFetch = vi.fn<ForwarderFetch>();
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
    });
    await forwarder.forward({
      detailType: 'user.registered.v1',
      detail: { eventId: 'e' },
    });
    expect(httpFetch).not.toHaveBeenCalled();
  });

  it('throws on a 5xx so EventBridge retries', async () => {
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch: statusFetch(502, 'Bad Gateway'),
    });
    await expect(
      forwarder.forward({ detailType: 'workout.logged.v1', detail: {} })
    ).rejects.toThrow(/5xx/);
  });

  it('throws NonRetryableWorkerError on a 4xx so EventBridge does not retry', async () => {
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch: statusFetch(401, 'Unauthorized'),
    });
    await expect(
      forwarder.forward({ detailType: 'workout.logged.v1', detail: {} })
    ).rejects.toBeInstanceOf(NonRetryableWorkerError);
  });

  it('propagates a fetch rejection (network error) so EventBridge retries', async () => {
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch: () => Promise.reject(new Error('network down')),
    });
    await expect(
      forwarder.forward({ detailType: 'workout.logged.v1', detail: {} })
    ).rejects.toThrow(/network down/);
  });

  it('aborts via the configured timeout', async () => {
    let signal: AbortSignal | undefined;
    const httpFetch: ForwarderFetch = (_url, init) => {
      signal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
      requestTimeoutMs: 20,
    });
    const promise = forwarder.forward({ detailType: 'workout.logged.v1', detail: {} });
    await expect(promise).rejects.toThrow();
    expect(signal?.aborted).toBe(true);
  });

  it('calls the key reader only on demand (not for skipped events)', async () => {
    const read = vi.fn<() => Promise<string>>().mockResolvedValue('k');
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: { read },
      httpFetch: okFetch(),
    });
    await forwarder.forward({ detailType: 'user.registered.v1', detail: {} });
    expect(read).not.toHaveBeenCalled();
    await forwarder.forward({ detailType: 'workout.logged.v1', detail: {} });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('decorates workout.logged.v1 with the user time zone when the lookup succeeds', async () => {
    const seen: string[] = [];
    const httpFetch: ForwarderFetch = async (_url, init) => {
      seen.push(init.body);
      return { status: 204, statusText: 'No Content' };
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
      timeZoneLookup: { lookup: async () => 'Australia/Sydney' },
    });
    await forwarder.forward({
      detailType: 'workout.logged.v1',
      detail: { eventId: 'e-1', userId: 'u-1' },
    });
    const body = JSON.parse(seen[0] ?? '{}') as { detail: Record<string, unknown> };
    expect(body.detail['timeZone']).toBe('Australia/Sydney');
  });

  it('forwards without a time zone when the lookup fails', async () => {
    const seen: string[] = [];
    const httpFetch: ForwarderFetch = async (_url, init) => {
      seen.push(init.body);
      return { status: 204, statusText: 'No Content' };
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
      timeZoneLookup: {
        lookup: async () => {
          throw new Error('progress down');
        },
      },
    });
    await forwarder.forward({
      detailType: 'workout.logged.v1',
      detail: { eventId: 'e-1', userId: 'u-1' },
    });
    const body = JSON.parse(seen[0] ?? '{}') as { detail: Record<string, unknown> };
    expect(body.detail['timeZone']).toBeUndefined();
  });

  it('forwards without a time zone when the lookup returns null', async () => {
    const seen: string[] = [];
    const httpFetch: ForwarderFetch = async (_url, init) => {
      seen.push(init.body);
      return { status: 204, statusText: 'No Content' };
    };
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch,
      timeZoneLookup: { lookup: async () => null },
    });
    await forwarder.forward({
      detailType: 'workout.logged.v1',
      detail: { eventId: 'e-1', userId: 'u-1' },
    });
    const body = JSON.parse(seen[0] ?? '{}') as { detail: Record<string, unknown> };
    expect(body.detail['timeZone']).toBeUndefined();
  });

  it('never calls the lookup on progress.level_up.v1', async () => {
    const lookup = vi.fn<(userId: string) => Promise<string | null>>().mockResolvedValue('UTC');
    const forwarder = new EventForwarder({
      eventsUrl: 'https://worker.example.com/events',
      keyReader: new StaticKeyReader('k'),
      httpFetch: okFetch(),
      timeZoneLookup: { lookup },
    });
    await forwarder.forward({
      detailType: 'progress.level_up.v1',
      detail: { eventId: 'e-1', userId: 'u-1' },
    });
    expect(lookup).not.toHaveBeenCalled();
  });
});
