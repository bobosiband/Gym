/**
 * Validates the `FROM_EMAIL` environment variable at synth time so
 * a missing or malformed value cannot ship to a Lambda. The format
 * check is lenient (one `@` with non-empty halves) because Gmail
 * accepts subaddresses the strict RFC 5322 regex would reject.
 */
export class FromEmail {
  private constructor(public readonly value: string) {
    Object.freeze(this);
  }

  public static resolve(): FromEmail {
    const raw = process.env['REMINDERS_FROM_EMAIL']?.trim() ?? '';
    if (raw.length === 0) {
      throw new Error(
        'REMINDERS_FROM_EMAIL must be set to the address reminder emails are sent from.'
      );
    }
    if (!FromEmail.looksLikeEmail(raw)) {
      throw new Error(`REMINDERS_FROM_EMAIL is not a valid email: ${raw}`);
    }
    return new FromEmail(raw);
  }

  private static looksLikeEmail(candidate: string): boolean {
    const atIndex = candidate.indexOf('@');
    if (atIndex <= 0 || atIndex === candidate.length - 1) {
      return false;
    }
    if (candidate.indexOf('@', atIndex + 1) !== -1) {
      return false;
    }
    return !/\s/.test(candidate);
  }
}
