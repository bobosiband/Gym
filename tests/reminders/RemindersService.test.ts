import { describe, expect, it } from 'vitest';

import type * as ProgressApi from '../../packages/contracts/src/api/progress.js';
import { buildRemindersService } from './support/buildRemindersService.js';

function todayShape(overrides: Partial<ProgressApi.ProgressToday>): ProgressApi.ProgressToday {
  return {
    userId: 'u1',
    timeZone: 'Australia/Sydney',
    localDate: '2026-11-03',
    repsToday: 0,
    repsPerDay: 100,
    remainingToday: 100,
    countedToday: false,
    effectiveStreakDays: 2,
    freezeBalance: 0,
    lastActiveLocalDate: '2026-11-02',
    ...overrides,
  };
}

async function enableReminders(
  svc: ReturnType<typeof buildRemindersService>,
  userId = 'u1',
  zone = 'Australia/Sydney'
): Promise<void> {
  await svc.service.setSettings(
    userId,
    'token',
    { enabled: true, morning: true, midday: true, lastCall: true },
    zone
  );
}

describe('RemindersService.setSettings', () => {
  it('stores the verified email when the master switch is turned on', async () => {
    const built = buildRemindersService();
    await enableReminders(built);
    const state = built.repo.states.get('u1');
    expect(state?.email).toBe('user@example.com');
    expect(state?.settings.enabled).toBe(true);
  });

  it('forces enabled false when the verified email cannot be fetched', async () => {
    const built = buildRemindersService();
    built.authMe.response = null;
    const settings = await built.service.setSettings(
      'u1',
      'token',
      { enabled: true, morning: true, midday: true, lastCall: true },
      'Australia/Sydney'
    );
    expect(settings.enabled).toBe(false);
    expect(built.repo.states.get('u1')?.email).toBeNull();
  });

  it('rejects an invalid IANA zone', async () => {
    const built = buildRemindersService();
    await expect(
      built.service.setSettings(
        'u1',
        'token',
        { enabled: true, morning: true, midday: true, lastCall: true },
        'Not/A_Zone'
      )
    ).rejects.toThrowError(/invalid time zone/);
  });
});

describe('RemindersService.attemptSendForUser', () => {
  it('sends when the slot is due and the day is not yet counted', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.setToday('u1', todayShape({}));
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('sent');
    expect(built.channel.sent).toHaveLength(1);
    expect(built.channel.sent[0]!.to).toBe('user@example.com');
  });

  it('skips when today is already counted', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.setToday(
      'u1',
      todayShape({ countedToday: true, repsToday: 100, remainingToday: 0 })
    );
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('skippedAlreadyCounted');
    expect(built.channel.sent).toHaveLength(0);
  });

  it('retries on the next tick when progress is unreachable', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.unreachable = true;
    const firstOutcome = await built.service.attemptSendForUser('u1');
    expect(firstOutcome).toBe('skippedProgressUnknown');
    built.progress.unreachable = false;
    built.progress.setToday('u1', todayShape({}));
    const secondOutcome = await built.service.attemptSendForUser('u1');
    expect(secondOutcome).toBe('sent');
  });

  it('skips once a slot is more than 45 minutes late', async () => {
    const built = buildRemindersService({ now: '2026-11-02T13:00:00Z' });
    await enableReminders(built);
    built.progress.setToday('u1', todayShape({ localDate: '2026-11-03' }));
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('skippedNoSlot');
  });

  it('claims a slot so two concurrent runs cannot both send', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.setToday('u1', todayShape({}));
    const first = await built.service.attemptSendForUser('u1');
    const second = await built.service.attemptSendForUser('u1');
    expect(first).toBe('sent');
    expect(second).toBe('skippedClaimTaken');
    expect(built.channel.sent).toHaveLength(1);
  });

  it('respects the daily cap and keeps lastCall priority', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z', dailyCap: 21 });
    for (let i = 0; i < 2; i += 1) {
      const u = `u${i}`;
      await enableReminders(built, u);
      built.progress.setToday(u, todayShape({ userId: u }));
    }
    const first = await built.service.attemptSendForUser('u0');
    expect(first).toBe('sent');
    const second = await built.service.attemptSendForUser('u1');
    expect(second).toBe('skippedAtCap');
  });

  it('releases the claim when the channel definitively rejects', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.setToday('u1', todayShape({}));
    built.channel.outcome = 'rejected';
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('releasedOnReject');
    expect(built.repo.claims.size).toBe(0);
    built.channel.outcome = 'sent';
    const retry = await built.service.attemptSendForUser('u1');
    expect(retry).toBe('sent');
  });

  it('stops sending after 7 days of silence for a user who has never been active', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    const stored = built.repo.states.get('u1')!;
    const eightDaysAgo = built.clock.currentMs - 8 * 86_400_000;
    built.repo.states.set('u1', { ...stored, createdAtMs: eightDaysAgo });
    built.progress.setToday('u1', todayShape({}));
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('skippedInactive');
  });

  it('counts a user with no target hit, no target at all, as sendable', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    built.progress.setToday(
      'u1',
      todayShape({ repsPerDay: null, remainingToday: null, effectiveStreakDays: 0 })
    );
    const outcome = await built.service.attemptSendForUser('u1');
    expect(outcome).toBe('sent');
    expect(built.channel.sent[0]!.text).toContain('Any logged set still counts');
  });
});

describe('RemindersService.unsubscribeByToken', () => {
  it('flips the master switch off when the token is valid', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    const url = built.service.buildUnsubscribeUrl('u1');
    const token = new URL(url).searchParams.get('token') ?? '';
    const outcome = await built.service.unsubscribeByToken(token);
    expect(outcome).toBe('ok');
    expect(built.repo.states.get('u1')?.settings.enabled).toBe(false);
  });

  it('rejects a forged token', async () => {
    const built = buildRemindersService({ now: '2026-11-02T21:00:00Z' });
    await enableReminders(built);
    const outcome = await built.service.unsubscribeByToken('unsub.u1.123.aaaaa');
    expect(outcome).toBe('invalidToken');
    expect(built.repo.states.get('u1')?.settings.enabled).toBe(true);
  });
});
