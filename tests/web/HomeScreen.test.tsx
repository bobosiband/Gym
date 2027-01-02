import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthApiClient } from '../../apps/web/src/api/AuthApiClient.js';
import { CatalogueApiClient } from '../../apps/web/src/api/CatalogueApiClient.js';
import { FetchHttpClient } from '../../apps/web/src/api/FetchHttpClient.js';
import { LoggingApiClient } from '../../apps/web/src/api/LoggingApiClient.js';
import { ProgressApiClient } from '../../apps/web/src/api/ProgressApiClient.js';
import { AppContext } from '../../apps/web/src/app/AppContext.js';
import type { AppDependencies } from '../../apps/web/src/app/AppDependencies.js';
import { AuthorizedRequest } from '../../apps/web/src/auth/AuthorizedRequest.js';
import { SessionManager } from '../../apps/web/src/auth/SessionManager.js';
import { TokenStore } from '../../apps/web/src/auth/TokenStore.js';
import { ExerciseCounterRegistry } from '../../apps/web/src/counters/ExerciseCounterRegistry.js';
import { Navigator } from '../../apps/web/src/routing/Navigator.js';
import { HomeScreen } from '../../apps/web/src/screens/HomeScreen.js';
import { InMemoryStorage } from './support/InMemoryStorage.js';
import { ScriptedFetch } from './support/ScriptedFetch.js';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function buildDeps(overrides: Partial<AppDependencies>): AppDependencies {
  const http = new FetchHttpClient();
  const storage = new InMemoryStorage();
  const tokenStore = new TokenStore(storage);
  tokenStore.save({ accessToken: 'tok', refreshToken: 'ref', expiresInSeconds: 900 });
  const authApi = new AuthApiClient(http, 'https://auth');
  const session = new SessionManager(tokenStore, authApi);
  const authorized = new AuthorizedRequest(session);
  return {
    authApi,
    loggingApi: new LoggingApiClient(http, 'https://log'),
    catalogueApi: new CatalogueApiClient(http, 'https://cat'),
    progressApi: null,
    remindersApi: null,
    achievementsApi: null,
    questsApi: null,
    session,
    authorized,
    navigator: new Navigator(window),
    newIdempotencyKey: () => 'k',
    exerciseCounters: new ExerciseCounterRegistry(),
    resolveTimeZone: () => 'UTC',
    ...overrides,
  };
}

describe('HomeScreen', () => {
  it('renders without the progress panels when the progress API is unavailable', async () => {
    const deps = buildDeps({ progressApi: null });
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <HomeScreen />
        </AppContext.Provider>
      );
    });
    expect(container.textContent).toContain('Welcome back');
    expect(container.textContent).not.toContain('Daily target');
    expect(container.textContent).not.toContain('Streak');
  });

  it('shows today reps, streak, and freezes when the progress API is reachable', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress',
        method: 'GET',
        status: 200,
        body: {
          progress: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            xp: 100,
            level: 2,
            xpToNextLevel: 150,
            streakDays: 5,
            effectiveStreakDays: 5,
            freezeBalance: 1,
            lastActiveLocalDate: '2026-11-02',
            dailyTarget: {
              exerciseId: 'pushup',
              repsPerDay: 100,
              durationDays: 30,
              startLocalDate: '2026-11-01',
              totalReps: 3_000,
              remainingReps: 2_460,
              completedDays: 5,
            },
          },
        },
      },
      {
        url: 'https://progress/progress/today',
        method: 'GET',
        status: 200,
        body: {
          today: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            localDate: '2026-11-03',
            repsToday: 40,
            repsPerDay: 100,
            remainingToday: 60,
            countedToday: false,
            effectiveStreakDays: 5,
            freezeBalance: 1,
            lastActiveLocalDate: '2026-11-02',
          },
        },
      },
    ]);
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps({
      progressApi: new ProgressApiClient(http, 'https://progress'),
      resolveTimeZone: () => 'Australia/Sydney',
    });
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <HomeScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    expect(container.textContent).toContain('40 of 100');
    expect(container.textContent).toContain('Left today');
    expect(container.textContent).toContain('60');
    expect(container.textContent).toContain('5 days');
    expect(fetchStub.requests.some((r) => r.url.endsWith('/progress/timezone'))).toBe(false);
  });

  it('fires a time-zone sync PUT when the browser zone differs from the server', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress',
        method: 'GET',
        status: 200,
        body: {
          progress: {
            userId: 'u1',
            timeZone: 'UTC',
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
      {
        url: 'https://progress/progress/today',
        method: 'GET',
        status: 200,
        body: {
          today: {
            userId: 'u1',
            timeZone: 'UTC',
            localDate: '2026-11-02',
            repsToday: 0,
            repsPerDay: null,
            remainingToday: null,
            countedToday: false,
            effectiveStreakDays: 0,
            freezeBalance: 0,
            lastActiveLocalDate: null,
          },
        },
      },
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
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps({
      progressApi: new ProgressApiClient(http, 'https://progress'),
      resolveTimeZone: () => 'Australia/Sydney',
    });
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <HomeScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    const tzRequest = fetchStub.requests.find((r) => r.url.endsWith('/progress/timezone'));
    expect(tzRequest).toBeDefined();
    expect(tzRequest!.body).toContain('"timeZone":"Australia/Sydney"');
  });

  it('does not fire a time-zone sync PUT when the browser zone matches', async () => {
    const fetchStub = new ScriptedFetch([
      {
        url: 'https://progress/progress',
        method: 'GET',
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
      {
        url: 'https://progress/progress/today',
        method: 'GET',
        status: 200,
        body: {
          today: {
            userId: 'u1',
            timeZone: 'Australia/Sydney',
            localDate: '2026-11-02',
            repsToday: 0,
            repsPerDay: null,
            remainingToday: null,
            countedToday: false,
            effectiveStreakDays: 0,
            freezeBalance: 0,
            lastActiveLocalDate: null,
          },
        },
      },
    ]);
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps({
      progressApi: new ProgressApiClient(http, 'https://progress'),
      resolveTimeZone: () => 'Australia/Sydney',
    });
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <HomeScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    expect(fetchStub.requests.some((r) => r.url.endsWith('/progress/timezone'))).toBe(false);
  });
});
