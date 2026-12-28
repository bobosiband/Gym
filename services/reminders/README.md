# services/reminders

Email reminders with a rendered countdown GIF for the last-call slot.

## Status

Built in Stage 4. Email channel only; a phone-notification channel is a planned follow-up (add a new `ReminderChannel` implementation beside `NodemailerReminderChannel` and register it in the runtime factory). The planned standalone mail service can replace the Gmail sender by adding one new class, same way.

## Endpoints

| Method | Path                             | Auth         | Purpose                            |
| ------ | -------------------------------- | ------------ | ---------------------------------- |
| GET    | /health                          | public       | liveness                           |
| GET    | /reminders/settings              | JWT bearer   | fetch the caller's preferences     |
| PUT    | /reminders/settings              | JWT bearer   | replace the caller's preferences   |
| GET    | /reminders/unsubscribe?token=... | signed token | HTML confirm page; changes nothing |
| POST   | /reminders/unsubscribe?token=... | signed token | turn reminders off                 |
| GET    | /reminders/countdown/{token}.gif | signed token | live countdown GIF                 |

## Slots

Three named slots fire in each user's local time. Every row is settable through `PutRemindersSettings`.

| Slot     | Local time | Purpose                                        |
| -------- | ---------- | ---------------------------------------------- |
| morning  | 08:00      | "Here is today's target"                       |
| midday   | 12:00      | "Here is what is left"                         |
| lastCall | 22:00      | "Two hours until the day ends" + countdown GIF |

Slots are skipped once they are more than 45 minutes late, and `lastCall` never slides past local midnight. The `nextDueAtMs` column on the state row is projected into a sparse GSI so the 15-minute tick can `Query` due users without scanning the table.

## Scheduling and deliverability

- One EventBridge rule fires the scheduler Lambda every 15 minutes.
- The scheduler walks the `byDueBucket` GSI, reads each due user's state, calls the progress service's internal route, and (if the day is not already counted) renders and sends the slot's email.
- A conditional `attribute_not_exists` write on the `CLAIM#<localDate>#<slot>` row is what stops two concurrent runs from sending the same user twice.
- A single atomic counter in the same table caps the service at 200 emails per UTC day. Morning and midday can collectively use up to `cap - 20`; last-call emails always have the last 20 slots reserved. Google's help page quotes a 500/day Gmail limit shared across the account, and the auth service's password resets draw from the same budget.
- When the channel returns `rejected` (SMTP 5xx), the slot claim is released so the next tick can retry; `unknown` keeps the claim to avoid a double-send.
- After 7 local days with no counted activity the service goes quiet until the user is active again. For a user who has never counted a day, the clock starts when they turned reminders on.

## Secrets and config

Loaded from SSM at Lambda cold start, batched into one `GetParameters` call:

- `/gym/auth/public/{jwks-url,issuer,audience}`: shared JWT verification params.
- `/gym/auth/smtp/{host,port,user,pass}`: Gmail SMTP creds, read-only.
- `/gym/reminders/internal/signing-key`: random SecureString used for unsubscribe + countdown HMAC tokens.
- `/gym/reminders/public/open-app-url`: the public Vercel URL users land on when they click the CTA.

Secrets are never logged, never serialised into events, and never printed. The Lambda has no permission to write to SSM.

## Countdown GIF

- Pure-JS encoder with proper LZW compression. No `canvas`, `sharp` or native image library.
- 60 frames at 1 fps, then holds. Netscape loop count is 1 so the animation never jumps back up.
- Palette is two colours (digits over a flat background); digits are drawn from a bundled 5x7 bitmap font scaled 6x.
- Response headers: `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, `Pragma: no-cache`, `Expires: 0`. Returned as real binary via API Gateway base64 encoding.
- `GET /reminders/countdown/{token}.gif` after midnight returns a single still frame saying the day is over.
- Nothing is logged or counted: the endpoint is a clock, not a tracking pixel.

## Stale-copy guarantee

Mail apps hold onto messages for hours. The template is written so the email still reads correctly when its numbers are stale:

- "Save your streak" only appears when `effectiveStreakDays > 0` and no freeze would cover today.
- Last-call subject lines never embed "2 hours left"; a stale open past 22:00 would misinform.
- The "Ends at midnight" text is real-text (not image-alt), so even mail apps that only show the first frame of the GIF (or no image at all) show the honest message beside the clock.

## Tests

- `tests/reminders/SlotScheduler.test.ts`: due-slot resolution and next-due computation (including a Sydney DST fall-back and a half-hour IANA zone).
- `tests/reminders/SignedTokens.test.ts`: HMAC token round-trip and forgery rejection for both namespaces.
- `tests/reminders/CountdownRenderer.test.ts`: GIF frame count, per-frame delay, max byte size, non-looping, and the `renderEnded` still frame.
- `tests/reminders/RemindersService.test.ts`: end-to-end service behaviour including concurrent-claim idempotency, the daily cap, the 7-day inactive cutoff, the "progress unknown" retry path, and the forged-unsubscribe rejection.

## Local run

There is no local HTTP dev-loop today; the Lambdas are built and deployed through `infra/reminders`. `pnpm --filter @gym/reminders test` runs the full test suite with no AWS or SMTP dependency.
