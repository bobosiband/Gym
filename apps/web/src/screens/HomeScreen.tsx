import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProgressApi } from '@gym/contracts';

import { useAppDependencies } from '../app/AppContext.js';
import { BadgesPanel } from './BadgesPanel.js';
import { DailyTargetPanel } from './DailyTargetPanel.js';
import { QuestHomeCard } from './QuestHomeCard.js';
import { RemindersPanel } from './RemindersPanel.js';

/**
 * Logged-in landing screen.
 *
 * Shows (in order): today's push-up progress against the active
 * daily target, the streak, the daily-target form, the reminders
 * switches, the earned-badges list, and the two primary actions.
 * Each panel only renders when its backing service URL is configured;
 * this is the optional-URL contract documented on `Env.load`.
 *
 * On first render the screen fires one time-zone-sync write so the
 * server's stored IANA zone matches the browser. The write is
 * fire-and-forget: a failure never blocks the rest of the screen.
 */
export function HomeScreen(): JSX.Element {
  const {
    navigator,
    authorized,
    progressApi,
    remindersApi,
    achievementsApi,
    questsApi,
    resolveTimeZone,
  } = useAppDependencies();
  const [progress, setProgress] = useState<ProgressApi.ProgressState | null>(null);
  const [today, setToday] = useState<ProgressApi.ProgressToday | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(progressApi !== null);
  const timeZoneSyncedRef = useRef<boolean>(false);

  const go = useCallback(
    (path: string) => () => {
      navigator.navigate(path);
    },
    [navigator]
  );

  const refresh = useCallback(async () => {
    if (progressApi === null) {
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [state, todayResponse] = await Promise.all([
        authorized.run((accessToken) => progressApi.getProgress(accessToken)),
        authorized.run((accessToken) => progressApi.getToday(accessToken)),
      ]);
      setProgress(state.progress);
      setToday(todayResponse.today);
    } catch {
      setLoadError('Could not load your progress. Pull to retry.');
    } finally {
      setLoading(false);
    }
  }, [authorized, progressApi]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (progressApi === null || progress === null || timeZoneSyncedRef.current) {
      return;
    }
    const browserZone = resolveTimeZone();
    if (browserZone.length === 0 || browserZone === progress.timeZone) {
      timeZoneSyncedRef.current = true;
      return;
    }
    timeZoneSyncedRef.current = true;
    void authorized
      .run((accessToken) => progressApi.setTimeZone(accessToken, browserZone))
      .then((response) => {
        setProgress(response.progress);
      })
      .catch(() => {
        // Time-zone sync is best-effort. A failure must not block the
        // rest of the home screen, so swallow silently.
      });
  }, [authorized, progress, progressApi, resolveTimeZone]);

  const onTargetUpdated = useCallback(
    (next: ProgressApi.ProgressState) => {
      setProgress(next);
      void refresh();
    },
    [refresh]
  );

  const anyPanel =
    progressApi !== null ||
    remindersApi !== null ||
    achievementsApi !== null ||
    questsApi !== null;

  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title">Welcome back</h1>
      {anyPanel ? (
        <div className="progress-grid">
          {progressApi !== null && loading && progress === null ? (
            <p aria-live="polite">Loading your progress...</p>
          ) : null}
          {loadError !== null ? (
            <p role="alert" className="form-error">
              {loadError}
            </p>
          ) : null}
          {progress !== null ? <StreakPanel progress={progress} today={today} /> : null}
          {progress !== null && progressApi !== null ? (
            <DailyTargetPanel
              today={today}
              progress={progress}
              client={progressApi}
              onUpdated={onTargetUpdated}
            />
          ) : null}
          {questsApi !== null ? (
            <QuestHomeCard client={questsApi} authorized={authorized} navigator={navigator} />
          ) : null}
          {remindersApi !== null ? <RemindersPanel client={remindersApi} /> : null}
          {achievementsApi !== null ? <BadgesPanel client={achievementsApi} /> : null}
        </div>
      ) : null}
      <p>Pick what to do next.</p>
      <div className="home-actions">
        <button type="button" onClick={go('/log-workout')}>
          Log a workout
        </button>
        <button type="button" onClick={go('/history')}>
          View history
        </button>
      </div>
    </section>
  );
}

interface StreakPanelProps {
  readonly progress: ProgressApi.ProgressState;
  readonly today: ProgressApi.ProgressToday | null;
}

function StreakPanel(props: StreakPanelProps): JSX.Element {
  const effectiveStreak = props.today?.effectiveStreakDays ?? props.progress.effectiveStreakDays;
  const freezeBalance = props.progress.freezeBalance;
  return (
    <section className="progress-card" aria-labelledby="streak-title">
      <header className="progress-card-header">
        <h2 id="streak-title">Streak</h2>
      </header>
      <dl className="progress-stats">
        <div>
          <dt>Current</dt>
          <dd>
            {effectiveStreak}
            {effectiveStreak === 1 ? ' day' : ' days'}
          </dd>
        </div>
        <div>
          <dt>Freezes</dt>
          <dd>{freezeBalance}</dd>
        </div>
      </dl>
    </section>
  );
}
