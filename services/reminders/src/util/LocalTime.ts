/**
 * Local-time helpers for the reminders service.
 *
 * All methods accept an IANA zone and work through `Intl.DateTimeFormat`
 * so daylight-saving transitions, half-hour and 45-minute offsets, and
 * every zone the Node ICU bundle knows about are handled without any
 * third-party `tz` dependency.
 */
export class LocalTime {
  private constructor() {
    // utility class; never instantiated
  }

  /**
   * Resolve `nowMs` (a UTC epoch) into the user's local
   * `YYYY-MM-DDTHH:mm` triple in `zone`. Returned object fields are
   * plain numbers so arithmetic ("is it at least 08:00 yet?") stays
   * obvious at the call site.
   */
  public static resolveLocal(
    nowMs: number,
    zone: string
  ): {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
    readonly date: string;
  } {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(nowMs));
    const map: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    const year = Number.parseInt(map['year'] ?? '0', 10);
    const month = Number.parseInt(map['month'] ?? '0', 10);
    const day = Number.parseInt(map['day'] ?? '0', 10);
    const hour = Number.parseInt(map['hour'] ?? '0', 10);
    const minute = Number.parseInt(map['minute'] ?? '0', 10);
    const date = `${year.toString().padStart(4, '0')}-${month
      .toString()
      .padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
    return { year, month, day, hour, minute, date };
  }

  /**
   * Find the UTC epoch at which `zone` first observes
   * `targetDate` + `targetHour`:`targetMinute`. Binary-searches in
   * minute steps so daylight-saving transitions and half-hour
   * offsets are handled without a tz library: the earliest UTC
   * instant whose local projection matches the asked-for date and
   * time wins.
   */
  public static utcMsAtLocal(
    zone: string,
    targetDate: string,
    targetHour: number,
    targetMinute: number
  ): number {
    const targetUtcGuess = Date.parse(`${targetDate}T${pad(targetHour)}:${pad(targetMinute)}:00Z`);
    if (Number.isNaN(targetUtcGuess)) {
      throw new Error(
        `LocalTime.utcMsAtLocal: invalid target ${targetDate} ${targetHour}:${targetMinute}`
      );
    }
    // Local offset is bounded by [-14:00, +14:00] IANA zones.
    let lo = targetUtcGuess - 15 * 60 * 60 * 1000;
    let hi = targetUtcGuess + 15 * 60 * 60 * 1000;
    const targetKey = `${targetDate}T${pad(targetHour)}:${pad(targetMinute)}`;
    while (lo + 60_000 < hi) {
      const mid = lo + Math.floor((hi - lo) / 2 / 60_000) * 60_000;
      const local = LocalTime.resolveLocal(mid, zone);
      const key = `${local.date}T${pad(local.hour)}:${pad(local.minute)}`;
      if (key < targetKey) {
        lo = mid + 60_000;
      } else {
        hi = mid;
      }
    }
    return hi;
  }

  /** Add `days` to `date` (a `YYYY-MM-DD` string) and return the result. */
  public static addDays(date: string, days: number): string {
    const base = Date.parse(`${date}T00:00:00Z`);
    if (Number.isNaN(base)) {
      throw new Error(`LocalTime.addDays: invalid date ${date}`);
    }
    const next = new Date(base + days * 86_400_000);
    const year = next.getUTCFullYear().toString().padStart(4, '0');
    const month = (next.getUTCMonth() + 1).toString().padStart(2, '0');
    const day = next.getUTCDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /** `true` if the given zone can be resolved by `Intl.DateTimeFormat`. */
  public static isValidZone(zone: string): boolean {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}
