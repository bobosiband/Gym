import { describe, expect, it, vi } from 'vitest';

import { SsmInternalKeyReader } from '../../services/achievements-forwarder/src/forwarder/SsmInternalKeyReader.js';

/**
 * Minimal fake of the SSM client's `send` method. Records the input
 * so tests can assert on the parameter name and decryption flag, and
 * returns a canned response.
 */
function fakeClient(response: { Parameter?: { Value?: string } } | Error): {
  readonly send: ReturnType<typeof vi.fn>;
} {
  return {
    send: vi.fn(async (_cmd: unknown) => {
      if (response instanceof Error) {
        throw response;
      }
      return response;
    }),
  };
}

describe('SsmInternalKeyReader', () => {
  it('fetches the parameter with decryption and returns the value', async () => {
    const client = fakeClient({ Parameter: { Value: 'super-secret-key' } });
    const reader = new SsmInternalKeyReader(
      client as never,
      '/gym/achievements/internal-events-key'
    );
    const value = await reader.read();
    expect(value).toBe('super-secret-key');
    expect(client.send).toHaveBeenCalledTimes(1);
    const command = client.send.mock.calls[0]![0] as {
      input: { Name: string; WithDecryption: boolean };
    };
    expect(command.input.Name).toBe('/gym/achievements/internal-events-key');
    expect(command.input.WithDecryption).toBe(true);
  });

  it('caches the value across repeated calls', async () => {
    const client = fakeClient({ Parameter: { Value: 'k' } });
    const reader = new SsmInternalKeyReader(client as never, '/p');
    await reader.read();
    await reader.read();
    await reader.read();
    expect(client.send).toHaveBeenCalledTimes(1);
  });

  it('throws when the parameter is missing', async () => {
    const client = fakeClient({ Parameter: {} });
    const reader = new SsmInternalKeyReader(client as never, '/p');
    await expect(reader.read()).rejects.toThrow(/missing or empty/);
  });

  it('throws when the parameter value is empty', async () => {
    const client = fakeClient({ Parameter: { Value: '' } });
    const reader = new SsmInternalKeyReader(client as never, '/p');
    await expect(reader.read()).rejects.toThrow(/missing or empty/);
  });
});
