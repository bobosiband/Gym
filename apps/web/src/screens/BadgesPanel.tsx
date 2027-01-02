import { useEffect, useMemo, useState } from 'react';
import type { AchievementsApi } from '@gym/contracts';

import type { AchievementsApiClient } from '../api/AchievementsApiClient.js';
import { useAppDependencies } from '../app/AppContext.js';

export interface BadgesPanelProps {
  readonly client: AchievementsApiClient;
}

const KIND_LABEL: Record<AchievementsApi.BadgeKind, string> = {
  workouts: 'Workouts',
  totalReps: 'Total reps',
  daysInARow: 'Days in a row',
  level: 'Level',
  stage: 'School',
};

/**
 * Lists the badges the signed-in user has earned, plus the next
 * threshold they are aiming for in each kind.
 *
 * Earned badges come from the authenticated `/achievements` route;
 * the "next to earn" tiles come from the public
 * `/achievements/catalogue` route so the panel renders something
 * sensible for a user who has not earned any badges yet.
 *
 * Hidden entirely when `VITE_ACHIEVEMENTS_API_URL` is unset; see
 * `Env.load`.
 */
export function BadgesPanel(props: BadgesPanelProps): JSX.Element {
  const { authorized } = useAppDependencies();
  const [earned, setEarned] = useState<readonly AchievementsApi.Achievement[]>([]);
  const [catalogue, setCatalogue] = useState<readonly AchievementsApi.BadgeCatalogueEntry[]>([]);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      authorized
        .run((accessToken) => props.client.list(accessToken))
        .then((response) => response.achievements)
        .catch(() => [] as readonly AchievementsApi.Achievement[]),
      props.client
        .catalogue()
        .then((response) => response.badges)
        .catch(() => [] as readonly AchievementsApi.BadgeCatalogueEntry[]),
    ])
      .then(([earnedList, catalogueList]) => {
        if (cancelled) return;
        setEarned(earnedList);
        setCatalogue(catalogueList);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setError('Could not load badges.');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [authorized, props.client]);

  const earnedIds = useMemo(() => new Set(earned.map((e) => e.badgeId)), [earned]);
  const nextByKind = useMemo(() => computeNextByKind(catalogue, earnedIds), [catalogue, earnedIds]);

  return (
    <section className="progress-card" aria-labelledby="badges-title">
      <header className="progress-card-header">
        <h2 id="badges-title">Badges</h2>
      </header>
      {!loaded ? <p aria-live="polite">Loading badges...</p> : null}
      {loaded && error !== null ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {loaded && earned.length === 0 ? (
        <p className="progress-empty">No badges yet. Log a workout to unlock your first one.</p>
      ) : null}
      {loaded && earned.length > 0 ? (
        <ul className="badges-list">
          {earned.map((badge) => (
            <li key={badge.badgeId} className="badge-pill">
              <strong>{badge.name}</strong>
              <span>{badge.description}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {loaded && nextByKind.length > 0 ? (
        <div className="badges-next">
          <p className="progress-empty">Next up</p>
          <ul className="badges-list">
            {nextByKind.map((entry) => (
              <li key={entry.badgeId} className="badge-pill badge-pill-locked">
                <strong>{KIND_LABEL[entry.kind]}</strong>
                <span>
                  {entry.name} at {entry.threshold.toLocaleString('en-AU')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function computeNextByKind(
  catalogue: readonly AchievementsApi.BadgeCatalogueEntry[],
  earnedIds: ReadonlySet<string>
): readonly AchievementsApi.BadgeCatalogueEntry[] {
  const nextByKind = new Map<AchievementsApi.BadgeKind, AchievementsApi.BadgeCatalogueEntry>();
  const sorted = [...catalogue].sort((a, b) => a.threshold - b.threshold);
  for (const entry of sorted) {
    if (earnedIds.has(entry.badgeId)) {
      continue;
    }
    if (nextByKind.has(entry.kind)) {
      continue;
    }
    nextByKind.set(entry.kind, entry);
  }
  return [...nextByKind.values()];
}
