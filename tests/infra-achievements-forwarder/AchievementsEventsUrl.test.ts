import { describe, expect, it } from 'vitest';

import { AchievementsEventsUrl } from '../../infra/achievements-forwarder/lib/AchievementsEventsUrl.js';

describe('AchievementsEventsUrl.resolve', () => {
  it('accepts an https URL ending in /events', () => {
    expect(AchievementsEventsUrl.resolve('https://gym.workers.dev/events')).toBe(
      'https://gym.workers.dev/events'
    );
  });

  it('trims whitespace', () => {
    expect(AchievementsEventsUrl.resolve('  https://gym.workers.dev/events\n')).toBe(
      'https://gym.workers.dev/events'
    );
  });

  it('rejects undefined with a pointer to the Worker URL shape', () => {
    expect(() => AchievementsEventsUrl.resolve(undefined)).toThrow(
      /ACHIEVEMENTS_EVENTS_URL must be set/
    );
  });

  it('rejects empty', () => {
    expect(() => AchievementsEventsUrl.resolve('  ')).toThrow(/empty/);
  });

  it('rejects non-absolute URLs', () => {
    expect(() => AchievementsEventsUrl.resolve('/events')).toThrow(/absolute URL/);
  });

  it('rejects http (not https)', () => {
    expect(() => AchievementsEventsUrl.resolve('http://gym.workers.dev/events')).toThrow(
      /must use https/
    );
  });

  it('rejects URLs whose path does not end in /events', () => {
    expect(() => AchievementsEventsUrl.resolve('https://gym.workers.dev/other')).toThrow(
      /must end with '\/events'/
    );
  });
});
