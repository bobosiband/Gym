import { useCallback, useEffect, useState } from 'react';
import type { RemindersApi } from '@gym/contracts';

import { HttpError } from '../api/HttpError.js';
import type { RemindersApiClient } from '../api/RemindersApiClient.js';
import { useAppDependencies } from '../app/AppContext.js';

export interface RemindersPanelProps {
  readonly client: RemindersApiClient;
}

const DEFAULT_SETTINGS: RemindersApi.RemindersSettings = {
  enabled: false,
  morning: true,
  midday: true,
  lastCall: true,
};

/**
 * Reminders switches on the home screen. One master toggle and
 * three per-slot toggles. Changes are saved on toggle (no "apply"
 * button) and the browser's IANA zone rides along in the request
 * so the server can schedule in the user's local time.
 *
 * Shown only when the reminders API URL is configured; see
 * {@link Env.load} for the optional-URL policy.
 */
export function RemindersPanel(props: RemindersPanelProps): JSX.Element {
  const { authorized, resolveTimeZone } = useAppDependencies();
  const [settings, setSettings] = useState<RemindersApi.RemindersSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    void authorized
      .run((accessToken) => props.client.getSettings(accessToken))
      .then((response) => {
        if (cancelled) return;
        setSettings(response.settings);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setError('Could not load reminder settings.');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [authorized, props.client]);

  const save = useCallback(
    async (next: RemindersApi.RemindersSettings) => {
      setSaving(true);
      setError(null);
      try {
        const response = await authorized.run((accessToken) =>
          props.client.putSettings(accessToken, next, resolveTimeZone())
        );
        setSettings(response.settings);
      } catch (err) {
        setError(err instanceof HttpError ? err.serverMessage : 'Could not save reminders.');
      } finally {
        setSaving(false);
      }
    },
    [authorized, props.client, resolveTimeZone]
  );

  const toggle = useCallback(
    (key: keyof RemindersApi.RemindersSettings) => () => {
      const next: RemindersApi.RemindersSettings = { ...settings, [key]: !settings[key] };
      setSettings(next);
      void save(next);
    },
    [settings, save]
  );

  if (!loaded) {
    return (
      <section className="progress-card" aria-labelledby="reminders-title">
        <header className="progress-card-header">
          <h2 id="reminders-title">Reminders</h2>
        </header>
        <p aria-live="polite">Loading reminders...</p>
      </section>
    );
  }

  return (
    <section className="progress-card" aria-labelledby="reminders-title">
      <header className="progress-card-header">
        <h2 id="reminders-title">Reminders</h2>
      </header>
      <p className="progress-empty">
        Up to three friendly emails a day in your local time. The master switch turns the whole
        thing off.
      </p>
      <div className="reminders-toggles">
        <label>
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={saving}
            onChange={toggle('enabled')}
          />
          <span>Send me reminders</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.morning}
            disabled={saving || !settings.enabled}
            onChange={toggle('morning')}
          />
          <span>Morning (08:00)</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.midday}
            disabled={saving || !settings.enabled}
            onChange={toggle('midday')}
          />
          <span>Midday (12:00)</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.lastCall}
            disabled={saving || !settings.enabled}
            onChange={toggle('lastCall')}
          />
          <span>Last call (22:00)</span>
        </label>
      </div>
      {error !== null ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
