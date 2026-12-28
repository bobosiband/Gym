import type { RemindersApi } from '@gym/contracts';

import type { AuthMePort } from '../auth/AuthMeClient.js';
import type { ReminderChannel } from '../channels/ReminderChannel.js';
import { EmailTemplate } from '../email/EmailTemplate.js';
import type { ProgressTodayPort } from '../progress/ProgressTodayClient.js';
import { ProgressUnreachableError } from '../progress/ProgressTodayClient.js';
import { SignedTokens } from '../tokens/SignedTokens.js';
import type { Clock } from '../util/Clock.js';
import type { IdGenerator } from '../util/IdGenerator.js';
import { LocalTime } from '../util/LocalTime.js';
import type { DailyCapIncrement, ReminderRepository } from './ReminderRepository.js';
import type { ReminderStateRecord } from './ReminderStateRecord.js';
import { SlotScheduler } from './SlotScheduler.js';

/**
 * Settings that the project ships with. `enabled: false` means
 * reminders stay off until the user explicitly turns them on, which
 * matches the design rule "offer it clearly right after they set a
 * target". Per-slot flags default to on, so a user flipping the
 * master switch gets the three-a-day cadence immediately.
 */
export const DEFAULT_SETTINGS: RemindersApi.RemindersSettings = {
  enabled: false,
  morning: true,
  midday: true,
  lastCall: true,
};

const INACTIVE_DAYS_CUTOFF = 7;
const SLOT_CLAIM_TTL_SECONDS = 36 * 60 * 60;
const CAP_RECORD_TTL_SECONDS = 48 * 60 * 60;

export interface RemindersServiceDeps {
  readonly repo: ReminderRepository;
  readonly channel: ReminderChannel;
  readonly progress: ProgressTodayPort;
  readonly authMe: AuthMePort;
  readonly tokens: SignedTokens;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly dailyCap: number;
  readonly unsubscribeBaseUrl: string;
  readonly countdownBaseUrl: string;
  readonly openAppUrl: string;
}

/**
 * Describes why `attemptSend` ended the way it did. Visible for
 * tests and for the structured CloudWatch log line.
 */
export type SendOutcome =
  | 'sent'
  | 'skippedAlreadyCounted'
  | 'skippedNoSlot'
  | 'skippedInactive'
  | 'skippedProgressUnknown'
  | 'skippedClaimTaken'
  | 'skippedAtCap'
  | 'skippedNoEmail'
  | 'releasedOnReject';

/**
 * Core service for the reminders bounded context.
 *
 * Responsibilities:
 *
 *  - Settings CRUD, including fetching the verified email on the
 *    `enabled: true` transition.
 *  - Unsubscribe via signed token (no login required).
 *  - The 15-minute tick: consult the progress service for the
 *    freshest numbers, decide whether a slot is due, claim it,
 *    render the email, and hand it to the {@link ReminderChannel}.
 *  - Advancing `nextDueAtMs` after each tick so the GSI points to
 *    the next relevant epoch.
 *
 * Nothing else in the Lambda handlers mutates state; the handlers
 * are pure dispatchers.
 */
export class RemindersService {
  public constructor(private readonly deps: RemindersServiceDeps) {}

  public async getSettings(userId: string): Promise<RemindersApi.RemindersSettings> {
    const existing = await this.deps.repo.getState(userId);
    return existing?.settings ?? DEFAULT_SETTINGS;
  }

  /**
   * Replace the user's settings. Fetches the verified email through
   * the auth service when the master switch moves from `false` to
   * `true`; an unverified email is treated as a soft failure (the
   * settings persist, but no slot fires until the email is
   * verified).
   */
  public async setSettings(
    userId: string,
    accessToken: string,
    settings: RemindersApi.RemindersSettings,
    timeZone: string
  ): Promise<RemindersApi.RemindersSettings> {
    if (!LocalTime.isValidZone(timeZone)) {
      throw new RemindersServiceError('BAD_REQUEST', `invalid time zone: ${timeZone}`);
    }
    const nowMs = this.deps.clock.nowMs();
    const existing = await this.deps.repo.getState(userId);
    const wasEnabled = existing?.settings.enabled ?? false;
    let email: string | null = existing?.email ?? null;
    if (settings.enabled && !wasEnabled) {
      const verified = await this.deps.authMe.fetchVerifiedEmail(accessToken);
      if (verified !== null && verified.emailVerified) {
        email = verified.email;
      }
    }
    const nextSettings: RemindersApi.RemindersSettings = {
      ...settings,
      enabled: settings.enabled && email !== null,
    };
    const next: ReminderStateRecord = {
      userId,
      timeZone,
      settings: nextSettings,
      email,
      nextDueAtMs: SlotScheduler.nextDueAt(nowMs, timeZone, {
        morning: nextSettings.enabled && nextSettings.morning,
        midday: nextSettings.enabled && nextSettings.midday,
        lastCall: nextSettings.enabled && nextSettings.lastCall,
      }).nextDueAtMs,
      lastCountedLocalDate: existing?.lastCountedLocalDate ?? null,
      createdAtMs: existing?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
    };
    await this.deps.repo.putState(next);
    return nextSettings;
  }

  /**
   * Unsubscribe path. The token identifies the user (no browser
   * session needed); on success the master switch flips to off.
   * Verification is strictly HMAC-based and timing-safe, so a
   * forged token fails.
   */
  public async unsubscribeByToken(token: string): Promise<'ok' | 'invalidToken'> {
    const payload = this.deps.tokens.verifyUnsubscribe(token);
    if (payload === null) {
      return 'invalidToken';
    }
    const existing = await this.deps.repo.getState(payload.userId);
    if (existing === null) {
      return 'ok';
    }
    const nowMs = this.deps.clock.nowMs();
    const nextSettings: RemindersApi.RemindersSettings = { ...existing.settings, enabled: false };
    await this.deps.repo.putState({
      ...existing,
      settings: nextSettings,
      nextDueAtMs: nowMs + 48 * 60 * 60 * 1000,
      updatedAtMs: nowMs,
    });
    return 'ok';
  }

  public buildUnsubscribeUrl(userId: string): string {
    const token = this.deps.tokens.signUnsubscribe({
      userId,
      issuedAtMs: this.deps.clock.nowMs(),
    });
    return `${this.deps.unsubscribeBaseUrl}/reminders/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  /**
   * Scheduler entry point for one user. Returns the outcome so the
   * caller can emit a structured log line and so tests can assert
   * on the exact decision the service made.
   */
  public async attemptSendForUser(userId: string): Promise<SendOutcome> {
    const existing = await this.deps.repo.getState(userId);
    if (existing === null || !existing.settings.enabled || existing.email === null) {
      return 'skippedNoEmail';
    }
    const nowMs = this.deps.clock.nowMs();
    const slotPlan = SlotScheduler.resolveDueSlot(nowMs, existing.timeZone, {
      morning: existing.settings.morning,
      midday: existing.settings.midday,
      lastCall: existing.settings.lastCall,
    });
    if (slotPlan === null) {
      await this.advanceNextDueAt(existing, nowMs);
      return 'skippedNoSlot';
    }
    let today;
    try {
      today = await this.deps.progress.fetchToday(userId);
    } catch (err) {
      if (err instanceof ProgressUnreachableError) {
        return 'skippedProgressUnknown';
      }
      throw err;
    }
    if (today.countedToday) {
      await this.deps.repo.putState({
        ...existing,
        lastCountedLocalDate: today.localDate,
        nextDueAtMs: SlotScheduler.nextDueAt(nowMs, today.timeZone, {
          morning: existing.settings.morning,
          midday: existing.settings.midday,
          lastCall: existing.settings.lastCall,
        }).nextDueAtMs,
        updatedAtMs: nowMs,
        timeZone: today.timeZone,
      });
      return 'skippedAlreadyCounted';
    }
    if (RemindersService.isInactive(nowMs, existing, today)) {
      await this.advanceNextDueAt(existing, nowMs);
      return 'skippedInactive';
    }
    const claim = await this.deps.repo.tryClaimSlot(
      userId,
      slotPlan.localDate,
      slotPlan.slot,
      SLOT_CLAIM_TTL_SECONDS
    );
    if (claim === 'alreadyClaimed') {
      await this.advanceNextDueAt(existing, nowMs);
      return 'skippedClaimTaken';
    }
    const capResult = await this.reserveDailyCap(slotPlan.slot);
    if (capResult === 'overCap') {
      await this.deps.repo.releaseSlotClaim(userId, slotPlan.localDate, slotPlan.slot);
      return 'skippedAtCap';
    }
    const unsubscribeUrl = this.buildUnsubscribeUrl(userId);
    const freezeAvailable =
      existing.settings.enabled && existing.settings.morning
        ? today.freezeBalance > 0
        : today.freezeBalance > 0;
    const countdownImageUrl =
      slotPlan.slot === 'lastCall' ? this.buildCountdownUrl(today.timeZone, today.localDate) : null;
    const rendered = EmailTemplate.render({
      slot: slotPlan.slot,
      localDate: slotPlan.localDate,
      remainingToday: today.remainingToday,
      repsPerDay: today.repsPerDay,
      repsToday: today.repsToday,
      effectiveStreakDays: today.effectiveStreakDays,
      freezeAvailable,
      countdownImageUrl,
      openAppUrl: this.deps.openAppUrl,
      unsubscribeUrl,
    });
    const email = existing.email;
    const sendResult = await this.deps.channel.send({
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: rendered.headers,
    });
    if (sendResult === 'rejected') {
      await this.deps.repo.releaseSlotClaim(userId, slotPlan.localDate, slotPlan.slot);
      return 'releasedOnReject';
    }
    await this.deps.repo.putState({
      ...existing,
      lastCountedLocalDate: existing.lastCountedLocalDate,
      nextDueAtMs: SlotScheduler.nextDueAt(nowMs, today.timeZone, {
        morning: existing.settings.morning,
        midday: existing.settings.midday,
        lastCall: existing.settings.lastCall,
      }).nextDueAtMs,
      updatedAtMs: nowMs,
      timeZone: today.timeZone,
    });
    return 'sent';
  }

  /**
   * Run the scheduler for every user whose nextDueAtMs has passed.
   * Processes users in GSI order, bailing out when the elapsed time
   * crosses `deadlineMs` so the next tick picks up where this one
   * left off.
   */
  public async runScheduler(
    nowMs: number,
    maxUsers: number,
    deadlineMs: number
  ): Promise<{ readonly processed: number; readonly outcomes: Record<SendOutcome, number> }> {
    const outcomes: Record<SendOutcome, number> = {
      sent: 0,
      skippedAlreadyCounted: 0,
      skippedNoSlot: 0,
      skippedInactive: 0,
      skippedProgressUnknown: 0,
      skippedClaimTaken: 0,
      skippedAtCap: 0,
      skippedNoEmail: 0,
      releasedOnReject: 0,
    };
    let cursor: string | null = null;
    let processed = 0;
    for (;;) {
      if (Date.now() >= deadlineMs || processed >= maxUsers) {
        break;
      }
      const page = await this.deps.repo.listDueUsers(nowMs, 25, cursor);
      for (const userId of page.userIds) {
        if (Date.now() >= deadlineMs || processed >= maxUsers) {
          return { processed, outcomes };
        }
        try {
          const outcome = await this.attemptSendForUser(userId);
          outcomes[outcome] += 1;
        } catch {
          outcomes.skippedProgressUnknown += 1;
        }
        processed += 1;
      }
      if (page.cursor === null) {
        break;
      }
      cursor = page.cursor;
    }
    return { processed, outcomes };
  }

  private async advanceNextDueAt(existing: ReminderStateRecord, nowMs: number): Promise<void> {
    const next = SlotScheduler.nextDueAt(nowMs, existing.timeZone, {
      morning: existing.settings.enabled && existing.settings.morning,
      midday: existing.settings.enabled && existing.settings.midday,
      lastCall: existing.settings.enabled && existing.settings.lastCall,
    });
    await this.deps.repo.putState({
      ...existing,
      nextDueAtMs: next.nextDueAtMs,
      updatedAtMs: nowMs,
    });
  }

  private async reserveDailyCap(slot: RemindersApi.ReminderSlot): Promise<DailyCapIncrement> {
    const utcDate = new Date(this.deps.clock.nowMs()).toISOString().slice(0, 10);
    const capAfterReservation = slot === 'lastCall' ? this.deps.dailyCap : this.deps.dailyCap - 20;
    if (capAfterReservation <= 0) {
      return this.deps.repo.incrementDailyCap(utcDate, 1, CAP_RECORD_TTL_SECONDS);
    }
    return this.deps.repo.incrementDailyCap(utcDate, capAfterReservation, CAP_RECORD_TTL_SECONDS);
  }

  private buildCountdownUrl(timeZone: string, localDate: string): string {
    const nextDay = LocalTime.addDays(localDate, 1);
    const endOfDayUtcMs = LocalTime.utcMsAtLocal(timeZone, nextDay, 0, 0);
    const token = this.deps.tokens.signCountdown({
      endOfDayUtcMs,
      issuedAtMs: this.deps.clock.nowMs(),
    });
    return `${this.deps.countdownBaseUrl}/reminders/countdown/${encodeURIComponent(token)}.gif`;
  }

  /**
   * Inactive users stop receiving reminders. For someone with a
   * logged activity in the last 7 days, `lastCountedLocalDate` is
   * the anchor. For someone who has never counted a day, the anchor
   * is the moment they turned reminders on (`createdAtMs`). Either
   * way, the cutoff is 7 local days of silence before the service
   * goes quiet.
   */
  private static isInactive(
    nowMs: number,
    existing: ReminderStateRecord,
    today: { readonly timeZone: string; readonly localDate: string }
  ): boolean {
    const todayMs = Date.parse(`${today.localDate}T00:00:00Z`);
    const lastCountedDate =
      existing.lastCountedLocalDate !== null ? existing.lastCountedLocalDate : null;
    if (lastCountedDate !== null) {
      const lastMs = Date.parse(`${lastCountedDate}T00:00:00Z`);
      if (!Number.isFinite(todayMs) || !Number.isFinite(lastMs)) {
        return false;
      }
      return todayMs - lastMs >= INACTIVE_DAYS_CUTOFF * 86_400_000;
    }
    void existing.timeZone;
    const ageMs = nowMs - existing.createdAtMs;
    return ageMs >= INACTIVE_DAYS_CUTOFF * 86_400_000;
  }
}

/**
 * Error class the handlers map to HTTP responses. Keeping this in
 * the same file as the service makes the surface easy to audit.
 */
export class RemindersServiceError extends Error {
  public constructor(
    public readonly code: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND',
    message: string
  ) {
    super(message);
    this.name = 'RemindersServiceError';
  }
}
