import { describe, expect, it } from 'vitest';

import { Env } from '../../apps/web/src/config/Env.js';

const REQUIRED: Readonly<Record<string, string>> = {
  VITE_AUTH_API_URL: 'https://auth/',
  VITE_AUTH_JWKS_URL: 'https://auth/.well-known/jwks.json',
  VITE_JWT_ISSUER: 'issuer',
  VITE_JWT_AUDIENCE: 'gym-api',
  VITE_CATALOGUE_API_URL: 'https://cat',
  VITE_LOGGING_API_URL: 'https://log',
};

describe('Env.load', () => {
  it('resolves optional URLs to null when they are missing', () => {
    const env = Env.load(REQUIRED);
    expect(env.progressApiUrl).toBeNull();
    expect(env.remindersApiUrl).toBeNull();
    expect(env.achievementsApiUrl).toBeNull();
    expect(env.authApiUrl).toBe('https://auth');
    expect(env.catalogueApiUrl).toBe('https://cat');
  });

  it('trims trailing slashes from optional URLs', () => {
    const env = Env.load({
      ...REQUIRED,
      VITE_PROGRESS_API_URL: 'https://prog/',
      VITE_REMINDERS_API_URL: 'https://rem/',
      VITE_ACHIEVEMENTS_API_URL: 'https://ach',
    });
    expect(env.progressApiUrl).toBe('https://prog');
    expect(env.remindersApiUrl).toBe('https://rem');
    expect(env.achievementsApiUrl).toBe('https://ach');
  });

  it('treats an empty optional URL as absent', () => {
    const env = Env.load({
      ...REQUIRED,
      VITE_PROGRESS_API_URL: '   ',
      VITE_REMINDERS_API_URL: '',
    });
    expect(env.progressApiUrl).toBeNull();
    expect(env.remindersApiUrl).toBeNull();
  });

  it('throws only for missing required variables, not optional ones', () => {
    const { VITE_AUTH_API_URL: _missing, ...incomplete } = REQUIRED;
    void _missing;
    expect(() => Env.load(incomplete)).toThrowError(/VITE_AUTH_API_URL/);
    expect(() => Env.load(REQUIRED)).not.toThrow();
  });
});
