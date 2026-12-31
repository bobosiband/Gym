import { useCallback, useEffect, useState } from 'react';
import type { QuestsApi } from '@gym/contracts';

import type { AuthorizedRequest } from '../auth/AuthorizedRequest.js';
import type { QuestsApiClient } from '../api/QuestsApiClient.js';
import type { Navigator } from '../routing/Navigator.js';

export interface QuestHomeCardProps {
  readonly client: QuestsApiClient;
  readonly authorized: AuthorizedRequest;
  readonly navigator: Navigator;
}

/**
 * Small summary card for the home screen: current stage, grade and
 * progress toward the weekly target. Opens /school when tapped.
 */
export function QuestHomeCard(props: QuestHomeCardProps): JSX.Element | null {
  const [me, setMe] = useState<QuestsApi.QuestMe | null>(null);
  const [failed, setFailed] = useState<boolean>(false);

  const refresh = useCallback(async () => {
    try {
      const response = await props.authorized.run((accessToken) =>
        props.client.getMe(accessToken)
      );
      setMe(response.me);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [props.authorized, props.client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (failed) return null;
  if (me === null) {
    return (
      <section className="progress-card quest-card" aria-labelledby="quest-card-title">
        <header className="progress-card-header">
          <h2 id="quest-card-title">School</h2>
        </header>
        <p>Loading...</p>
      </section>
    );
  }

  const openSchool = (): void => props.navigator.navigate('/school');

  if (me.status === 'notStarted') {
    return (
      <section className="progress-card quest-card" aria-labelledby="quest-card-title">
        <header className="progress-card-header">
          <h2 id="quest-card-title">School</h2>
        </header>
        <p>Pick where you start.</p>
        <button type="button" onClick={openSchool}>
          Open the school
        </button>
      </section>
    );
  }

  if (me.status === 'finishedLine') {
    return (
      <section className="progress-card quest-card" aria-labelledby="quest-card-title">
        <header className="progress-card-header">
          <h2 id="quest-card-title">School</h2>
        </header>
        <p>Cap and gown earned.</p>
        <button type="button" onClick={openSchool}>
          See your path
        </button>
      </section>
    );
  }

  const pct = me.daysNeeded === 0 ? 0 : Math.min(100, Math.round((me.daysThisWeek / me.daysNeeded) * 100));
  const statusLabel =
    me.status === 'waitingForNextWeek'
      ? 'Week finished. Next week opens soon.'
      : me.status === 'choosingNextStage'
        ? 'Pick your next stage.'
        : `${me.daysThisWeek} of ${me.daysNeeded} days this week`;

  return (
    <section className="progress-card quest-card" aria-labelledby="quest-card-title">
      <header className="progress-card-header">
        <h2 id="quest-card-title">School</h2>
      </header>
      <dl className="progress-stats">
        <div>
          <dt>Stage</dt>
          <dd>{me.stageId ?? '-'}</dd>
        </div>
        <div>
          <dt>Grade</dt>
          <dd>{me.gradeId ?? '-'}</dd>
        </div>
        <div>
          <dt>Good weeks</dt>
          <dd>{me.goodWeeksInARow}</dd>
        </div>
      </dl>
      <p className="quest-card-status" aria-live="polite">
        {statusLabel}
      </p>
      <div
        className="quest-card-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={me.daysNeeded}
        aria-valuenow={me.daysThisWeek}
      >
        <div className="quest-card-progress-bar" style={{ width: `${pct}%` }} />
      </div>
      <button type="button" onClick={openSchool}>
        Open the school
      </button>
    </section>
  );
}
