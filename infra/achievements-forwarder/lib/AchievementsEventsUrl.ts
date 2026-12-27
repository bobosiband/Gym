/**
 * Validator for the `ACHIEVEMENTS_EVENTS_URL` config value.
 *
 * `ACHIEVEMENTS_EVENTS_URL` is the fully-qualified URL of the
 * achievements Cloudflare Worker's `POST /events` webhook. The
 * forwarder Lambda posts every supported EventBridge event there.
 * Validated at synth time so a typo never becomes a silent "events
 * go nowhere" deploy.
 */
export class AchievementsEventsUrl {
  /**
   * Validate and normalise a raw `ACHIEVEMENTS_EVENTS_URL` value.
   *
   * @throws {Error} When missing, not an absolute `https://` URL, or
   *   does not end with the `/events` path.
   */
  public static resolve(raw: string | undefined): string {
    if (raw === undefined) {
      throw new Error(
        "ACHIEVEMENTS_EVENTS_URL must be set to the achievements Worker's https URL " +
          "ending in '/events' (for example 'https://gym-achievements.workers.dev/events')."
      );
    }
    const value = raw.trim();
    if (value.length === 0) {
      throw new Error('ACHIEVEMENTS_EVENTS_URL is empty.');
    }
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`ACHIEVEMENTS_EVENTS_URL must be an absolute URL, got '${value}'.`);
    }
    if (parsed.protocol !== 'https:') {
      throw new Error(`ACHIEVEMENTS_EVENTS_URL must use https, got protocol '${parsed.protocol}'.`);
    }
    if (!parsed.pathname.endsWith('/events')) {
      throw new Error(
        `ACHIEVEMENTS_EVENTS_URL must end with '/events', got path '${parsed.pathname}'.`
      );
    }
    return value;
  }
}
