import { describe, expect, it } from 'vitest';

import { FetchHttpClient } from '../../apps/web/src/api/FetchHttpClient.js';
import { ProgressApiClient } from '../../apps/web/src/api/ProgressApiClient.js';
import { ScriptedFetch } from './support/ScriptedFetch.js';

describe('ProgressApiClient', () => {
  it('attaches the bearer token to GET /progress', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress',
        method: 'GET',
        status: 200,
        body: {
          progress: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            xp: 10,
            level: 1,
            xpToNextLevel: 90,
            streakDays: 3,
            effectiveStreakDays: 3,
            freezeBalance: 1,
            lastActiveLocalDate: '2026-11-02',
            dailyTarget: null,
          },
        },
      },
    ]);
    const client = new ProgressApiClient(
      new FetchHttpClient(fetchStub.asFetch()),
      'https://progress'
    );
    const response = await client.getProgress('tok');
    expect(response.progress.xp).toBe(10);
    expect(fetchStub.requests[0]!.headers['authorization']).toBe('Bearer tok');
  });

  it('attaches the bearer token to GET /progress/today', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress/today',
        method: 'GET',
        status: 200,
        body: {
          today: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            localDate: '2026-11-02',
            repsToday: 40,
            repsPerDay: 100,
            remainingToday: 60,
            countedToday: false,
            effectiveStreakDays: 3,
            freezeBalance: 1,
            lastActiveLocalDate: '2026-11-01',
          },
        },
      },
    ]);
    const client = new ProgressApiClient(
      new FetchHttpClient(fetchStub.asFetch()),
      'https://progress'
    );
    const response = await client.getToday('tok');
    expect(response.today.remainingToday).toBe(60);
    expect(fetchStub.requests[0]!.headers['authorization']).toBe('Bearer tok');
  });

  it('sends the time zone on PUT /progress/timezone', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress/timezone',
        method: 'PUT',
        status: 200,
        body: {
          progress: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            xp: 0,
            level: 1,
            xpToNextLevel: 100,
            streakDays: 0,
            effectiveStreakDays: 0,
            freezeBalance: 0,
            lastActiveLocalDate: null,
            dailyTarget: null,
          },
        },
      },
    ]);
    const client = new ProgressApiClient(
      new FetchHttpClient(fetchStub.asFetch()),
      'https://progress'
    );
    await client.setTimeZone('tok', 'Australia/Sydney');
    expect(fetchStub.requests[0]!.body).toContain('"timeZone":"Australia/Sydney"');
  });

  it('posts a daily target', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress/daily-target',
        method: 'POST',
        status: 200,
        body: {
          progress: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            xp: 0,
            level: 1,
            xpToNextLevel: 100,
            streakDays: 0,
            effectiveStreakDays: 0,
            freezeBalance: 0,
            lastActiveLocalDate: null,
            dailyTarget: {
              exerciseId: 'pushup',
              repsPerDay: 100,
              durationDays: 30,
              startLocalDate: '2026-11-02',
              totalReps: 3000,
              remainingReps: 3000,
              completedDays: 0,
            },
          },
        },
      },
    ]);
    const client = new ProgressApiClient(
      new FetchHttpClient(fetchStub.asFetch()),
      'https://progress'
    );
    const response = await client.setDailyTarget('tok', { repsPerDay: 100, durationDays: 30 });
    expect(response.progress.dailyTarget?.repsPerDay).toBe(100);
    const requestBody = fetchStub.requests[0]!.body ?? '';
    expect(requestBody).toContain('"repsPerDay":100');
    expect(requestBody).toContain('"durationDays":30');
  });
});
