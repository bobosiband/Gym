import nodemailer, { type Transporter } from 'nodemailer';

import type { ReminderChannel, ReminderMessage, ReminderSendResult } from './ReminderChannel.js';

/**
 * SMTP configuration bundle. Loaded from SSM at cold start by the
 * runtime factory, then passed into this class so the channel itself
 * does not know anything about SSM or environment variables.
 */
export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly pass: string;
}

/**
 * {@link ReminderChannel} backed by Nodemailer over SMTP. Production
 * uses the same Gmail SMTP account as the auth service's verification
 * mails; the two services share the daily send budget.
 *
 * The transporter is reused across warm invocations so the TLS
 * handshake amortises. A concrete positive or negative response is
 * mapped to `sent` / `rejected`; an ambiguous failure (network drop,
 * timeout, unknown SMTP code) becomes `unknown` so the slot claim is
 * kept and no retry risks a double-send.
 */
export class NodemailerReminderChannel implements ReminderChannel {
  private readonly transporter: Transporter;
  private readonly from: string;

  public constructor(config: SmtpConfig, from: string) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: {
        user: config.user,
        pass: config.pass,
      },
    });
    this.from = from;
  }

  public async send(message: ReminderMessage): Promise<ReminderSendResult> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        headers: message.headers,
      });
      return 'sent';
    } catch (err) {
      if (NodemailerReminderChannel.isDefinitiveRefusal(err)) {
        return 'rejected';
      }
      return 'unknown';
    }
  }

  /**
   * 5xx SMTP responses are permanent failures (bad recipient, policy
   * refusal, over-size body). Treat them as definitive so the claim
   * can be released and a retry attempted in the next tick. 4xx and
   * network-level errors are ambiguous and leave the claim in place.
   */
  private static isDefinitiveRefusal(err: unknown): boolean {
    if (err === null || typeof err !== 'object') {
      return false;
    }
    const responseCode = (err as { responseCode?: unknown }).responseCode;
    if (typeof responseCode === 'number' && responseCode >= 500 && responseCode < 600) {
      return true;
    }
    return false;
  }
}
