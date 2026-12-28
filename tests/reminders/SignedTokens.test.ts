import { describe, expect, it } from 'vitest';

import { SignedTokens } from '../../services/reminders/src/tokens/SignedTokens.js';

const KEY = 'z'.repeat(48);

describe('SignedTokens', () => {
  it('rejects a key shorter than 32 characters', () => {
    expect(() => new SignedTokens('short')).toThrowError(/signingKey/);
  });

  it('round-trips an unsubscribe token', () => {
    const tokens = new SignedTokens(KEY);
    const token = tokens.signUnsubscribe({ userId: 'u1', issuedAtMs: 1700000000000 });
    const payload = tokens.verifyUnsubscribe(token);
    expect(payload).toEqual({ userId: 'u1', issuedAtMs: 1700000000000 });
  });

  it('round-trips a countdown token', () => {
    const tokens = new SignedTokens(KEY);
    const token = tokens.signCountdown({ endOfDayUtcMs: 1700000000000, issuedAtMs: 1700000000000 });
    const payload = tokens.verifyCountdown(token);
    expect(payload).toEqual({ endOfDayUtcMs: 1700000000000, issuedAtMs: 1700000000000 });
  });

  it('rejects a forged unsubscribe token', () => {
    const tokens = new SignedTokens(KEY);
    const good = tokens.signUnsubscribe({ userId: 'u1', issuedAtMs: 1700000000000 });
    const forged = `${good.slice(0, -4)}XXXX`;
    expect(tokens.verifyUnsubscribe(forged)).toBeNull();
  });

  it('rejects a countdown token under the unsubscribe namespace', () => {
    const tokens = new SignedTokens(KEY);
    const countdown = tokens.signCountdown({ endOfDayUtcMs: 1700000000000, issuedAtMs: 1 });
    expect(tokens.verifyUnsubscribe(countdown)).toBeNull();
  });

  it('rejects a token with the wrong number of segments', () => {
    const tokens = new SignedTokens(KEY);
    expect(tokens.verifyUnsubscribe('unsub.u1.123')).toBeNull();
    expect(tokens.verifyCountdown('count.123.456')).toBeNull();
  });
});
