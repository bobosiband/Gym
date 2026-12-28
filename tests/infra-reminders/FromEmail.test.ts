import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FromEmail } from '../../infra/reminders/lib/FromEmail.js';

const ENV_KEY = 'REMINDERS_FROM_EMAIL';
let original: string | undefined;

beforeEach(() => {
  original = process.env[ENV_KEY];
  delete process.env[ENV_KEY];
});

afterEach(() => {
  if (original === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = original;
  }
});

describe('FromEmail.resolve', () => {
  it('reads the variable and freezes the value', () => {
    process.env[ENV_KEY] = 'noreply@example.com';
    const resolved = FromEmail.resolve();
    expect(resolved.value).toBe('noreply@example.com');
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it('throws when the variable is missing', () => {
    expect(() => FromEmail.resolve()).toThrowError(/REMINDERS_FROM_EMAIL/);
  });

  it('throws when the variable is empty after trimming', () => {
    process.env[ENV_KEY] = '   ';
    expect(() => FromEmail.resolve()).toThrowError(/REMINDERS_FROM_EMAIL/);
  });

  it('rejects a value with no @', () => {
    process.env[ENV_KEY] = 'not-an-email';
    expect(() => FromEmail.resolve()).toThrowError(/not a valid email/);
  });

  it('rejects a value with internal whitespace', () => {
    process.env[ENV_KEY] = 'foo bar@example.com';
    expect(() => FromEmail.resolve()).toThrowError(/not a valid email/);
  });
});
