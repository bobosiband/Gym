import type { RemindersApi } from '@gym/contracts';

/**
 * Pool of copy variants per slot. Keeping at least five rotations
 * per slot stops the daily cadence from feeling automated, and the
 * pick-by-local-date rule means no user sees the same line two days
 * in a row even if they read every slot.
 *
 * Lines intentionally avoid guilt, fantasy, emojis, and any
 * reference to "reps left" counts: the templates render concrete
 * figures above or below the copy, and the copy itself must still
 * read sensibly if those figures are stale (mail apps can hold onto
 * an email for hours before opening it).
 */
export const EMAIL_COPY: Record<
  RemindersApi.ReminderSlot,
  {
    readonly introLines: readonly string[];
    readonly ctaLabel: string;
    readonly subjectPrefix: string;
  }
> = {
  morning: {
    introLines: [
      'Fresh day, fresh page. Pick a time that works and chip away.',
      'Mornings are forgiving. Start when you can, finish before you forget.',
      'A quiet set now is worth two frantic sets later.',
      'Put the phone down after this, not before the first rep.',
      'Short on time? Three sets of ten still counts.',
      'No warm-up excuses. Shake out, elbows in, go.',
    ],
    ctaLabel: 'Open the app',
    subjectPrefix: "Here's today's target",
  },
  midday: {
    introLines: [
      'Afternoon check-in. A few sets scattered through the day still count.',
      'Quick break between meetings? That is enough for a set.',
      'Remember: the target is a minimum, not a ceiling.',
      'Still clear? Plenty of time. Still at zero? Also plenty of time.',
      'Halfway through the day beats halfway through the target.',
      'A set between emails will not kill your flow.',
    ],
    ctaLabel: 'Open the app',
    subjectPrefix: 'Still time to finish',
  },
  lastCall: {
    introLines: [
      'Last call. Two hours of daylight on this one.',
      'The clock below counts down to midnight. One set closes the day.',
      'Streak math is simple: finish before midnight or do not.',
      'A short set now, bed at the usual time. Clean trade.',
      'Phone down after this, back on the floor.',
      'Night ends either way. Your call whether it ends counted.',
    ],
    ctaLabel: 'Finish the day',
    subjectPrefix: '',
  },
};

/**
 * Pick one intro line, cycling by local date so a user does not see
 * the same opener on consecutive days. The local date is used (not
 * UTC) because a user who logs late in their day should still see a
 * fresh line the next morning.
 */
export function pickIntroLine(slot: RemindersApi.ReminderSlot, localDate: string): string {
  const lines = EMAIL_COPY[slot].introLines;
  const dayIndex = dayIndexFromDate(localDate);
  const pick = lines[dayIndex % lines.length];
  return pick ?? lines[0] ?? '';
}

function dayIndexFromDate(localDate: string): number {
  const parsed = Date.parse(`${localDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.floor(parsed / 86_400_000);
}
