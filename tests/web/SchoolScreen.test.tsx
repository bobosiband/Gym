import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthApiClient } from '../../apps/web/src/api/AuthApiClient.js';
import { CatalogueApiClient } from '../../apps/web/src/api/CatalogueApiClient.js';
import { FetchHttpClient } from '../../apps/web/src/api/FetchHttpClient.js';
import { LoggingApiClient } from '../../apps/web/src/api/LoggingApiClient.js';
import { QuestsApiClient } from '../../apps/web/src/api/QuestsApiClient.js';
import { AppContext } from '../../apps/web/src/app/AppContext.js';
import type { AppDependencies } from '../../apps/web/src/app/AppDependencies.js';
import { AuthorizedRequest } from '../../apps/web/src/auth/AuthorizedRequest.js';
import { SessionManager } from '../../apps/web/src/auth/SessionManager.js';
import { TokenStore } from '../../apps/web/src/auth/TokenStore.js';
import { ExerciseCounterRegistry } from '../../apps/web/src/counters/ExerciseCounterRegistry.js';
import { Navigator } from '../../apps/web/src/routing/Navigator.js';
import { SchoolScreen } from '../../apps/web/src/screens/SchoolScreen.js';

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

const CATALOGUE_BODY = {
  lines: [
    {
      id: 'school',
      title: 'School',
      stages: [
        {
          id: 'kindergarten',
          title: 'Kindergarten',
          daysPerWeek: 3,
          dailyBonusGains: 10,
          badgeId: 'stage-kindergarten',
          graduation: false,
          nextStageIds: ['primary'],
          grades: [{ id: 'kindergarten', title: 'Kindergarten', dailyPushups: 10, dailySets: 2 }],
        },
        {
          id: 'primary',
          title: 'Primary school',
          daysPerWeek: 3,
          dailyBonusGains: 20,
          badgeId: 'stage-primary',
          graduation: false,
          nextStageIds: [],
          grades: [{ id: 'year-1', title: 'Year 1', dailyPushups: 15, dailySets: 3 }],
        },
      ],
    },
  ],
};

const NOT_STARTED_ME = {
  me: {
    userId: 'u1',
    timeZone: 'UTC',
    status: 'notStarted',
    questLineId: null,
    stageId: null,
    gradeId: null,
    goodWeeksInARow: 0,
    daysThisWeek: 0,
    daysNeeded: 0,
    weekEndsLocalDate: null,
    lastWeekPassed: false,
    pushupsToday: 0,
    setsToday: 0,
    dailyPushups: 0,
    dailySets: 0,
    stagesCompleted: [],
    nextStageChoices: [],
  },
};

const ACTIVE_ME = {
  me: {
    userId: 'u1',
    timeZone: 'UTC',
    status: 'active',
    questLineId: 'school',
    stageId: 'kindergarten',
    gradeId: 'kindergarten',
    goodWeeksInARow: 0,
    daysThisWeek: 1,
    daysNeeded: 3,
    weekEndsLocalDate: '2027-01-08',
    lastWeekPassed: false,
    pushupsToday: 10,
    setsToday: 0,
    dailyPushups: 10,
    dailySets: 2,
    stagesCompleted: [],
    nextStageChoices: [],
  },
};

function buildDeps(questsApi: QuestsApiClient | null): AppDependencies {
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
    questsApi,
    session,
    authorized,
    navigator: new Navigator(window),
    newIdempotencyKey: () => 'k',
    exerciseCounters: new ExerciseCounterRegistry(),
    resolveTimeZone: () => 'UTC',
  };
}

const EMPTY_CARDS = { reportCards: [] };

describe('SchoolScreen', () => {
  it('shows a graceful message when quests are not configured', async () => {
    const deps = buildDeps(null);
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <SchoolScreen />
        </AppContext.Provider>
      );
    });
    expect(container.textContent).toContain('not available');
  });

  it('renders every stage and grade from the catalogue', async () => {
    const fetchStub = new ScriptedFetch([
      { url: 'https://quests/quests/lines', method: 'GET', status: 200, body: CATALOGUE_BODY },
      { url: 'https://quests/quests/me', method: 'GET', status: 200, body: NOT_STARTED_ME },
      {
        url: 'https://quests/quests/me/report-cards',
        method: 'GET',
        status: 200,
        body: EMPTY_CARDS,
      },
    ]);
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps(new QuestsApiClient(http, 'https://quests'));
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <SchoolScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    expect(container.textContent).toContain('Kindergarten');
    expect(container.textContent).toContain('Primary school');
    expect(container.textContent).toContain('10 push-ups or 2 sets');
  });

  it('skips the confirmation dialog the very first time a user picks a grade', async () => {
    const fetchStub = new ScriptedFetch([
      { url: 'https://quests/quests/lines', method: 'GET', status: 200, body: CATALOGUE_BODY },
      { url: 'https://quests/quests/me', method: 'GET', status: 200, body: NOT_STARTED_ME },
      {
        url: 'https://quests/quests/me/report-cards',
        method: 'GET',
        status: 200,
        body: EMPTY_CARDS,
      },
      {
        url: 'https://quests/quests/me/position',
        method: 'PUT',
        status: 200,
        body: ACTIVE_ME,
      },
    ]);
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps(new QuestsApiClient(http, 'https://quests'));
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <SchoolScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    const buttons = Array.from(container.querySelectorAll('button'));
    const kgButton = buttons.find(
      (b) => b.textContent?.includes('Kindergarten') && b.textContent?.includes('10 push-ups')
    );
    expect(kgButton).toBeDefined();
    await act(async () => {
      kgButton!.click();
    });
    await flush();
    const putCall = fetchStub.requests.find((r) => r.url.endsWith('/quests/me/position'));
    expect(putCall).toBeDefined();
    expect(putCall!.body).toContain('"gradeId":"kindergarten"');
  });

  it('warns before changing grade when the user already has one', async () => {
    const fetchStub = new ScriptedFetch([
      { url: 'https://quests/quests/lines', method: 'GET', status: 200, body: CATALOGUE_BODY },
      { url: 'https://quests/quests/me', method: 'GET', status: 200, body: ACTIVE_ME },
      {
        url: 'https://quests/quests/me/report-cards',
        method: 'GET',
        status: 200,
        body: EMPTY_CARDS,
      },
    ]);
    const http = new FetchHttpClient(fetchStub.asFetch());
    const deps = buildDeps(new QuestsApiClient(http, 'https://quests'));
    await act(async () => {
      root.render(
        <AppContext.Provider value={deps}>
          <SchoolScreen />
        </AppContext.Provider>
      );
    });
    await flush();
    const buttons = Array.from(container.querySelectorAll('button'));
    const year1Button = buttons.find((b) => b.textContent?.includes('Year 1'));
    expect(year1Button).toBeDefined();
    await act(async () => {
      year1Button!.click();
    });
    await flush();
    // Dialog opens but no PUT fires yet.
    expect(container.textContent).toContain('Change grade?');
    expect(fetchStub.requests.some((r) => r.url.endsWith('/quests/me/position'))).toBe(false);
  });
});
