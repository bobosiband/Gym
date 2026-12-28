import type * as ProgressApi from '../../../packages/contracts/src/api/progress.js';
import type * as RemindersApi from '../../../packages/contracts/src/api/reminders.js';

import type {
  AuthMePort,
  VerifiedEmailResult,
} from '../../../services/reminders/src/auth/AuthMeClient.js';
import type {
  ReminderChannel,
  ReminderMessage,
  ReminderSendResult,
} from '../../../services/reminders/src/channels/ReminderChannel.js';
import type { ProgressTodayPort } from '../../../services/reminders/src/progress/ProgressTodayClient.js';
import { ProgressUnreachableError } from '../../../services/reminders/src/progress/ProgressTodayClient.js';
import type {
  DailyCapIncrement,
  ReminderRepository,
  SlotClaimOutcome,
} from '../../../services/reminders/src/reminders/ReminderRepository.js';
import type { ReminderStateRecord } from '../../../services/reminders/src/reminders/ReminderStateRecord.js';
import {
  DEFAULT_SETTINGS,
  RemindersService,
} from '../../../services/reminders/src/reminders/RemindersService.js';
import { SignedTokens } from '../../../services/reminders/src/tokens/SignedTokens.js';
import type { Clock } from '../../../services/reminders/src/util/Clock.js';
import type { IdGenerator } from '../../../services/reminders/src/util/IdGenerator.js';

const SIGNING_KEY = 'a'.repeat(48);

/**
 * Deterministic clock with a mutable epoch and ISO cursor.
 */
export class StubClock implements Clock {
  public currentMs: number;

  public constructor(startIso: string) {
    this.currentMs = Date.parse(startIso);
  }

  public nowMs(): number {
    return this.currentMs;
  }

  public nowIso(): string {
    return new Date(this.currentMs).toISOString();
  }

  public advanceMinutes(minutes: number): void {
    this.currentMs += minutes * 60_000;
  }
}

/**
 * Deterministic id generator.
 */
export class SequentialIdGenerator implements IdGenerator {
  private cursor = 0;

  public newId(): string {
    this.cursor += 1;
    return `id-${this.cursor}`;
  }
}

/**
 * In-memory repository backing the service in tests.
 */
export class InMemoryReminderRepository implements ReminderRepository {
  public readonly states: Map<string, ReminderStateRecord> = new Map();
  public readonly claims: Set<string> = new Set();
  public readonly caps: Map<string, number> = new Map();

  public async getState(userId: string): Promise<ReminderStateRecord | null> {
    return this.states.get(userId) ?? null;
  }

  public async putState(record: ReminderStateRecord): Promise<void> {
    this.states.set(record.userId, record);
  }

  public async listDueUsers(
    nowMs: number,
    limit: number,
    cursor: string | null
  ): Promise<{ readonly userIds: readonly string[]; readonly cursor: string | null }> {
    void cursor;
    const due: string[] = [];
    for (const state of this.states.values()) {
      if (state.nextDueAtMs <= nowMs) {
        due.push(state.userId);
      }
    }
    due.sort();
    return { userIds: due.slice(0, limit), cursor: null };
  }

  public async tryClaimSlot(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot,
    ttlSeconds: number
  ): Promise<SlotClaimOutcome> {
    void ttlSeconds;
    const key = `${userId}|${localDate}|${slot}`;
    if (this.claims.has(key)) {
      return 'alreadyClaimed';
    }
    this.claims.add(key);
    return 'acquired';
  }

  public async releaseSlotClaim(
    userId: string,
    localDate: string,
    slot: RemindersApi.ReminderSlot
  ): Promise<void> {
    this.claims.delete(`${userId}|${localDate}|${slot}`);
  }

  public async incrementDailyCap(
    utcDate: string,
    cap: number,
    ttlSeconds: number
  ): Promise<DailyCapIncrement> {
    void ttlSeconds;
    const current = this.caps.get(utcDate) ?? 0;
    if (current >= cap) {
      return 'overCap';
    }
    const next = current + 1;
    this.caps.set(utcDate, next);
    if (next >= cap) {
      return 'atCap';
    }
    return 'withinCap';
  }
}

/**
 * Recording channel so tests assert on sent messages without
 * touching Nodemailer.
 */
export class RecordingReminderChannel implements ReminderChannel {
  public readonly sent: ReminderMessage[] = [];
  public outcome: ReminderSendResult = 'sent';

  public async send(message: ReminderMessage): Promise<ReminderSendResult> {
    this.sent.push(message);
    return this.outcome;
  }
}

/**
 * Progress port stub. `today` returns the configured value; when
 * `unreachable` is true the port throws
 * {@link ProgressUnreachableError} so the service's retry behaviour
 * can be asserted.
 */
export class StubProgressTodayClient implements ProgressTodayPort {
  public unreachable = false;
  public todayByUser: Map<string, ProgressApi.ProgressToday> = new Map();

  public setToday(userId: string, today: ProgressApi.ProgressToday): void {
    this.todayByUser.set(userId, today);
  }

  public async fetchToday(userId: string): Promise<ProgressApi.ProgressToday> {
    if (this.unreachable) {
      throw new ProgressUnreachableError('stub unreachable');
    }
    const today = this.todayByUser.get(userId);
    if (today === undefined) {
      throw new ProgressUnreachableError(`no stub set for ${userId}`);
    }
    return today;
  }
}

/**
 * `AuthMe` port stub.
 */
export class StubAuthMeClient implements AuthMePort {
  public response: VerifiedEmailResult | null = {
    email: 'user@example.com',
    emailVerified: true,
  };

  public async fetchVerifiedEmail(_accessToken: string): Promise<VerifiedEmailResult | null> {
    void _accessToken;
    return this.response;
  }
}

export interface BuiltRemindersService {
  readonly service: RemindersService;
  readonly repo: InMemoryReminderRepository;
  readonly channel: RecordingReminderChannel;
  readonly progress: StubProgressTodayClient;
  readonly authMe: StubAuthMeClient;
  readonly tokens: SignedTokens;
  readonly clock: StubClock;
  readonly ids: SequentialIdGenerator;
}

export function buildRemindersService(
  opts: {
    now?: string;
    dailyCap?: number;
    unsubscribeBaseUrl?: string;
    countdownBaseUrl?: string;
    openAppUrl?: string;
  } = {}
): BuiltRemindersService {
  const clock = new StubClock(opts.now ?? '2026-11-02T20:00:00Z');
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryReminderRepository();
  const channel = new RecordingReminderChannel();
  const progress = new StubProgressTodayClient();
  const authMe = new StubAuthMeClient();
  const tokens = new SignedTokens(SIGNING_KEY);
  const service = new RemindersService({
    repo,
    channel,
    progress,
    authMe,
    tokens,
    clock,
    ids,
    dailyCap: opts.dailyCap ?? 200,
    unsubscribeBaseUrl: opts.unsubscribeBaseUrl ?? 'https://api.example.com',
    countdownBaseUrl: opts.countdownBaseUrl ?? 'https://api.example.com',
    openAppUrl: opts.openAppUrl ?? 'https://app.example.com',
  });
  return { service, repo, channel, progress, authMe, tokens, clock, ids };
}

export const DEFAULTS = DEFAULT_SETTINGS;
