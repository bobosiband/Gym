import type { RemindersApi } from '@gym/contracts';

import { EMAIL_COPY, pickIntroLine } from './EmailCopy.js';
import { EmailEscape } from './EmailEscape.js';
import { EmailStyle as E } from './EmailStyle.js';

/**
 * Facts rendered into a reminder email. All values are expected to
 * match what the progress service reported at send time.
 *
 *  - `remainingToday`: push-ups still to do today. `null` when no
 *    target is active today; the template then renders a neutral
 *    "any logged set counts" panel.
 *  - `repsPerDay`, `repsToday`: shown as context so the user sees
 *    today's progress proportion at a glance.
 *  - `effectiveStreakDays`: used to decide whether the body can
 *    truthfully say "save your streak" (only when > 0).
 *  - `freezeAvailable`: `true` when a freeze would cover today.
 *    When set, the body never claims the streak will be lost.
 *  - `countdownImageUrl`: last-call only; `null` for the other
 *    slots. When non-null, the template embeds the <img> plus the
 *    static "Ends at midnight" text next to it.
 *  - `openAppUrl`, `unsubscribeUrl`: button and footer links.
 */
export interface EmailData {
  readonly slot: RemindersApi.ReminderSlot;
  readonly localDate: string;
  readonly remainingToday: number | null;
  readonly repsPerDay: number | null;
  readonly repsToday: number;
  readonly effectiveStreakDays: number;
  readonly freezeAvailable: boolean;
  readonly countdownImageUrl: string | null;
  readonly openAppUrl: string;
  readonly unsubscribeUrl: string;
}

/**
 * Rendered email ready for a {@link ReminderChannel}.
 */
export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * Renders the three reminder templates.
 *
 * Every template is a 600px-max table layout with inline styles so
 * mail clients that strip `<style>` blocks still show the design.
 * Every important datum is real text so the email remains readable
 * with images blocked.
 *
 * The countdown GIF is embedded alongside - never instead of - the
 * "Ends at midnight" line, because some clients show only the first
 * frame of an animated GIF and some save an early copy of the image
 * for hours. The real text next to the clock is the authoritative
 * signal.
 */
export class EmailTemplate {
  private constructor() {
    // utility class; never instantiated
  }

  public static render(data: EmailData): RenderedEmail {
    const subject = EmailTemplate.renderSubject(data);
    const html = EmailTemplate.renderHtml(data);
    const text = EmailTemplate.renderText(data);
    const headers: Record<string, string> = {
      'List-Unsubscribe': `<${data.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
    return { subject, html, text, headers };
  }

  private static renderSubject(data: EmailData): string {
    if (data.slot === 'lastCall') {
      const remaining = data.remainingToday;
      if (remaining !== null && remaining > 0) {
        return `${remaining} push-ups before midnight`;
      }
      return 'One more set before midnight';
    }
    const prefix = EMAIL_COPY[data.slot].subjectPrefix;
    if (data.repsPerDay !== null) {
      return `${prefix}: ${data.repsPerDay} push-ups`;
    }
    return 'Daily push-up check-in';
  }

  private static renderHtml(data: EmailData): string {
    const escape = EmailEscape.html;
    const intro = escape(pickIntroLine(data.slot, data.localDate));
    const statsPanel = EmailTemplate.renderStatsPanel(data);
    const streakLine = EmailTemplate.renderStreakLine(data);
    const countdown = EmailTemplate.renderCountdown(data);
    const ctaLabel = escape(EMAIL_COPY[data.slot].ctaLabel);
    const unsubscribeUrl = escape(data.unsubscribeUrl);
    const openAppUrl = escape(data.openAppUrl);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(EmailTemplate.renderSubject(data))}</title>
</head>
<body style="margin:0;padding:0;background:${E.color.background};font-family:${E.font.stack};color:${E.color.ink};">
  <center>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${E.color.background};">
      <tr>
        <td align="center" style="padding:${E.space.lg} ${E.space.sm};">
          <table role="presentation" width="${E.layout.widthPx}" cellspacing="0" cellpadding="0" style="width:100%;max-width:${E.layout.widthPx}px;background:${E.color.card};border-radius:${E.radius.panel};">
            <tr>
              <td style="padding:${E.space.lg} ${E.layout.paddingPx}px;">
                <p style="margin:0 0 ${E.space.xs} 0;font-size:${E.font.sizeSmall};color:${E.color.inkMuted};letter-spacing:0.08em;text-transform:uppercase;">Gym</p>
                <p style="margin:0 0 ${E.space.lg} 0;font-size:${E.font.sizeBase};color:${E.color.ink};line-height:1.45;">${intro}</p>
                ${statsPanel}
                ${streakLine}
                ${countdown}
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:${E.space.lg} 0 ${E.space.sm} 0;">
                  <tr>
                    <td>
                      <a href="${openAppUrl}" style="display:inline-block;padding:${E.space.sm} ${E.space.lg};background:${E.color.accent};color:${E.color.accentInk};font-weight:${E.font.weightBold};font-size:${E.font.sizeBase};text-decoration:none;border-radius:${E.radius.button};">${ctaLabel}</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:${E.space.sm} ${E.layout.paddingPx}px ${E.space.lg};border-top:1px solid ${E.color.soft};font-size:${E.font.sizeSmall};color:${E.color.inkMuted};line-height:1.5;">
                <p style="margin:0 0 ${E.space.xs} 0;">You are getting this because you turned Gym reminders on.</p>
                <p style="margin:0;"><a href="${unsubscribeUrl}" style="color:${E.color.inkMuted};text-decoration:underline;">Turn reminders off</a></p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </center>
</body>
</html>`;
  }

  private static renderStatsPanel(data: EmailData): string {
    const escape = EmailEscape.html;
    if (data.repsPerDay === null) {
      return `
        <p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeSmall};color:${E.color.inkMuted};text-transform:uppercase;letter-spacing:0.08em;">No target yet</p>
        <p style="margin:0 0 ${E.space.md} 0;font-size:${E.font.sizeBase};line-height:1.45;">Any logged set still counts the day. Pick a daily target when you are ready.</p>`;
    }
    const remaining = data.remainingToday ?? 0;
    const headline = remaining === 0 ? 'Done for today' : `${remaining}`;
    const sub =
      remaining === 0
        ? `All ${escape(String(data.repsPerDay))} reps logged today.`
        : `push-ups to go today (${escape(String(data.repsToday))} of ${escape(String(data.repsPerDay))} done)`;
    const barFill = EmailTemplate.progressFraction(data.repsToday, data.repsPerDay);
    const barWidth = Math.round(barFill * 100);
    return `
      <p style="margin:0 0 ${E.space.xs} 0;font-size:${E.font.sizeSmall};color:${E.color.inkMuted};text-transform:uppercase;letter-spacing:0.08em;">Remaining today</p>
      <p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeHuge};line-height:1;font-weight:${E.font.weightBold};color:${E.color.ink};">${escape(headline)}</p>
      <p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeBase};color:${E.color.inkMuted};">${sub}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 ${E.space.md} 0;">
        <tr>
          <td height="10" style="background:${E.color.soft};border-radius:${E.radius.panel};">
            <table role="presentation" width="${barWidth}%" cellspacing="0" cellpadding="0">
              <tr><td height="10" style="background:${E.color.accent};border-radius:${E.radius.panel};">&nbsp;</td></tr>
            </table>
          </td>
        </tr>
      </table>`;
  }

  private static renderStreakLine(data: EmailData): string {
    const escape = EmailEscape.html;
    if (data.effectiveStreakDays <= 0) {
      return `<p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeBase};color:${E.color.inkMuted};">No streak yet. Today is a fine day to start one.</p>`;
    }
    if (data.freezeAvailable) {
      return `<p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeBase};color:${E.color.inkMuted};">Current streak: <strong style="color:${E.color.ink};">${escape(String(data.effectiveStreakDays))} days</strong>. A freeze would cover today, so you have a buffer.</p>`;
    }
    const label =
      data.slot === 'lastCall' ? 'Save your streak before midnight.' : 'Keep your streak going.';
    return `<p style="margin:0 0 ${E.space.sm} 0;font-size:${E.font.sizeBase};color:${E.color.inkMuted};">Current streak: <strong style="color:${E.color.ink};">${escape(String(data.effectiveStreakDays))} days</strong>. ${escape(label)}</p>`;
  }

  private static renderCountdown(data: EmailData): string {
    if (data.countdownImageUrl === null) {
      return '';
    }
    const escape = EmailEscape.html;
    return `
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 ${E.space.sm} 0;">
        <tr>
          <td style="padding-right:${E.space.sm};vertical-align:middle;">
            <img src="${escape(data.countdownImageUrl)}" alt="Ends at midnight" width="140" height="56" style="display:block;border:0;outline:none;text-decoration:none;" />
          </td>
          <td style="vertical-align:middle;font-size:${E.font.sizeBase};color:${E.color.ink};font-weight:${E.font.weightBold};">
            Ends at midnight
          </td>
        </tr>
      </table>`;
  }

  private static renderText(data: EmailData): string {
    const intro = pickIntroLine(data.slot, data.localDate);
    const lines: string[] = [];
    lines.push('Gym');
    lines.push('');
    lines.push(intro);
    lines.push('');
    if (data.repsPerDay === null) {
      lines.push('No target yet. Any logged set still counts the day.');
    } else {
      const remaining = data.remainingToday ?? 0;
      if (remaining === 0) {
        lines.push(`Done for today. All ${data.repsPerDay} reps logged.`);
      } else {
        lines.push(
          `${remaining} push-ups to go today (${data.repsToday} of ${data.repsPerDay} done).`
        );
      }
    }
    if (data.effectiveStreakDays > 0) {
      if (data.freezeAvailable) {
        lines.push(`Current streak: ${data.effectiveStreakDays} days. A freeze would cover today.`);
      } else if (data.slot === 'lastCall') {
        lines.push(`Current streak: ${data.effectiveStreakDays} days. Save it before midnight.`);
      } else {
        lines.push(`Current streak: ${data.effectiveStreakDays} days. Keep it going.`);
      }
    } else {
      lines.push('No streak yet. Today is a fine day to start one.');
    }
    lines.push('');
    if (data.countdownImageUrl !== null) {
      lines.push('Ends at midnight.');
      lines.push('');
    }
    lines.push(`${EMAIL_COPY[data.slot].ctaLabel}: ${data.openAppUrl}`);
    lines.push('');
    lines.push(`Turn reminders off: ${data.unsubscribeUrl}`);
    return lines.join('\n');
  }

  private static progressFraction(repsToday: number, repsPerDay: number): number {
    if (repsPerDay <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, repsToday / repsPerDay));
  }
}
