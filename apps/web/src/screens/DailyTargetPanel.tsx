import { useCallback, useState } from 'react';
import type { ProgressApi } from '@gym/contracts';

import { HttpError } from '../api/HttpError.js';
import type { ProgressApiClient } from '../api/ProgressApiClient.js';
import { useAppDependencies } from '../app/AppContext.js';

export interface DailyTargetPanelProps {
  readonly today: ProgressApi.ProgressToday | null;
  readonly progress: ProgressApi.ProgressState | null;
  readonly client: ProgressApiClient;
  readonly onUpdated: (next: ProgressApi.ProgressState) => void;
}

const MIN_REPS = 1;
const MAX_REPS = 10_000;
const MIN_DAYS = 1;
const MAX_DAYS = 365;

/**
 * Daily target card for the home screen.
 *
 * Shows today's reps vs the target, remaining reps for today (not the
 * lifetime remainder on `dailyTarget.remainingReps`), and a form that
 * sets or replaces the target. When an active target would be
 * replaced, a lightweight confirm dialog warns the user that their
 * current target's progress will reset.
 *
 * Only `remainingToday` is surfaced as "today's number"; the lifetime
 * `dailyTarget.remainingReps` is shown separately as "reps left on
 * the plan" so the two are never confused.
 */
export function DailyTargetPanel(props: DailyTargetPanelProps): JSX.Element {
  const { authorized } = useAppDependencies();
  const [editing, setEditing] = useState<boolean>(false);
  const [repsPerDay, setRepsPerDay] = useState<string>(
    props.today?.repsPerDay !== undefined && props.today?.repsPerDay !== null
      ? String(props.today.repsPerDay)
      : '50'
  );
  const [durationDays, setDurationDays] = useState<string>(
    props.progress?.dailyTarget?.durationDays !== undefined
      ? String(props.progress.dailyTarget.durationDays)
      : '30'
  );
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState<boolean>(false);

  const activeTarget = props.today?.repsPerDay !== null && props.today?.repsPerDay !== undefined;

  const resetForm = useCallback(() => {
    setEditing(false);
    setConfirmReplace(false);
    setError(null);
  }, []);

  const onSave = useCallback(async () => {
    setError(null);
    const repsPerDayNum = Number.parseInt(repsPerDay, 10);
    const durationDaysNum = Number.parseInt(durationDays, 10);
    if (!Number.isFinite(repsPerDayNum) || repsPerDayNum < MIN_REPS || repsPerDayNum > MAX_REPS) {
      setError(`Reps per day must be between ${MIN_REPS} and ${MAX_REPS}.`);
      return;
    }
    if (
      !Number.isFinite(durationDaysNum) ||
      durationDaysNum < MIN_DAYS ||
      durationDaysNum > MAX_DAYS
    ) {
      setError(`Duration must be between ${MIN_DAYS} and ${MAX_DAYS} days.`);
      return;
    }
    setSubmitting(true);
    try {
      const response = await authorized.run((accessToken) =>
        props.client.setDailyTarget(accessToken, {
          repsPerDay: repsPerDayNum,
          durationDays: durationDaysNum,
        })
      );
      props.onUpdated(response.progress);
      resetForm();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  }, [authorized, durationDays, props, repsPerDay, resetForm]);

  const onStartEdit = useCallback(() => {
    if (activeTarget) {
      setConfirmReplace(true);
      return;
    }
    setEditing(true);
  }, [activeTarget]);

  const onConfirmReplace = useCallback(() => {
    setConfirmReplace(false);
    setEditing(true);
  }, []);

  const repsToday = props.today?.repsToday ?? 0;
  const remainingToday = props.today?.remainingToday ?? null;

  return (
    <section className="progress-card" aria-labelledby="daily-target-title">
      <header className="progress-card-header">
        <h2 id="daily-target-title">Daily target</h2>
        {!editing && !confirmReplace ? (
          <button type="button" onClick={onStartEdit} className="secondary">
            {activeTarget ? 'Change target' : 'Set target'}
          </button>
        ) : null}
      </header>
      {activeTarget && !editing && !confirmReplace ? (
        <dl className="progress-stats">
          <div>
            <dt>Today</dt>
            <dd>
              {repsToday}
              {' of '}
              {props.today?.repsPerDay}
            </dd>
          </div>
          <div>
            <dt>Left today</dt>
            <dd>{remainingToday ?? 0}</dd>
          </div>
          {props.progress?.dailyTarget !== null && props.progress?.dailyTarget !== undefined ? (
            <div>
              <dt>Plan</dt>
              <dd>
                {props.progress.dailyTarget.repsPerDay}
                {' reps for '}
                {props.progress.dailyTarget.durationDays}
                {' days'}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {!activeTarget && !editing && !confirmReplace ? (
        <p className="progress-empty">
          Set a daily push-up target to start building a streak. One logged set still counts for the
          day even without a target.
        </p>
      ) : null}
      {confirmReplace ? (
        <div
          role="alertdialog"
          aria-labelledby="confirm-replace-title"
          className="progress-confirm"
        >
          <p id="confirm-replace-title">
            Replacing the current target resets its progress. Start a new one anyway?
          </p>
          <div className="progress-actions">
            <button type="button" onClick={onConfirmReplace}>
              Start new target
            </button>
            <button type="button" className="secondary" onClick={resetForm}>
              Keep current target
            </button>
          </div>
        </div>
      ) : null}
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSave();
          }}
          className="progress-form"
          noValidate
        >
          <label>
            Reps per day
            <input
              type="number"
              inputMode="numeric"
              min={MIN_REPS}
              max={MAX_REPS}
              value={repsPerDay}
              onChange={(e) => setRepsPerDay(e.target.value)}
              required
            />
          </label>
          <label>
            Duration (days)
            <input
              type="number"
              inputMode="numeric"
              min={MIN_DAYS}
              max={MAX_DAYS}
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
              required
            />
          </label>
          {error !== null ? (
            <p role="alert" className="form-error">
              {error}
            </p>
          ) : null}
          <div className="progress-actions">
            <button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save target'}
            </button>
            <button type="button" className="secondary" onClick={resetForm}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function describeError(err: unknown): string {
  if (err instanceof HttpError) {
    return err.serverMessage.length > 0 ? err.serverMessage : 'Could not save the target.';
  }
  return 'Could not save the target. Check your connection and try again.';
}
