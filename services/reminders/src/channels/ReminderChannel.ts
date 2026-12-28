/**
 * Outbound message to be delivered to one user through a
 * {@link ReminderChannel}. Keeping this shape small and
 * channel-neutral is what lets a phone-notification channel plug in
 * later without touching the rules.
 *
 *  - `to`: the user's recipient address.
 *  - `subject`, `html`, `text`: the rendered email body.
 *  - `headers`: extra RFC 822 headers (notably List-Unsubscribe).
 *  - `bypassDailyCap`: when `true` the channel sends regardless of
 *    the shared daily cap counter. Only used for owner-only test
 *    sends; the regular slot path always leaves it `false`.
 */
export interface ReminderMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Result of a channel-send attempt. `sent` means the downstream
 * accepted the message. `rejected` means it definitively refused:
 * the service MAY release the slot claim so a retry can try again
 * next tick. `unknown` means the downstream was unreachable or the
 * response was ambiguous: the service must NOT release the claim,
 * because a later retry risks a double-send.
 */
export type ReminderSendResult = 'sent' | 'rejected' | 'unknown';

/**
 * Port for everything that can deliver a reminder to a user. The
 * only production adapter today is {@link NodemailerReminderChannel}
 * (Gmail SMTP). A phone-notification channel is a new file beside
 * it; the slot scheduler never cares which channel a user runs on.
 */
export interface ReminderChannel {
  send(message: ReminderMessage): Promise<ReminderSendResult>;
}
