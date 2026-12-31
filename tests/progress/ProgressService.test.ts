import { describe, expect, it } from 'vitest';

import type { WorkoutLoggedV1 } from '../../packages/contracts/src/events/workoutLogged.v1.js';
import { buildProgressService } from './support/buildProgressService.js';

function pushup(overrides: Partial<WorkoutLoggedV1>): WorkoutLoggedV1 {
  return {
    eventId: '00000000-0000-4000-8000-000000000000',
    userId: 'u1',
    workoutId: '00000000-0000-4000-8000-000000000001',
    loggedAt: '2026-11-02T00:00:00',
    exerciseId: 'pushup',
    kind: 'pushup',
    reps: 50,
    ...overrides,
  };
}

describe('ProgressService.getProgress', () => {
  it('seeds a fresh state row for a new user and reports level 1', async () => {
    const { service, progress } = buildProgressService();
    const state = await service.getProgress('u1');
    expect(state.userId).toBe('u1');
    expect(state.level).toBe(1);
    expect(state.xp).toBe(0);
    expect(state.streakDays).toBe(0);
    expect(state.freezeBalance).toBe(0);
    expect(state.lastActiveLocalDate).toBeNull();
    expect(progress.state.get('u1')).toBeDefined();
  });

  it('reflects the stored time zone in the response', async () => {
    const { service } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    const state = await service.getProgress('u1');
    expect(state.timeZone).toBe('Australia/Sydney');
  });
});

describe('ProgressService.setTimeZone', () => {
  it('rejects an invalid IANA zone', async () => {
    const { service } = buildProgressService();
    await expect(service.setTimeZone('u1', 'Not/A_Zone')).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.message.includes('invalid IANA time zone')
    );
  });
});

describe('ProgressService.setDailyTarget', () => {
  it('stores a daily target with totalReps and remainingReps', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    const state = await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    expect(state.dailyTarget).toEqual({
      exerciseId: 'pushup',
      repsPerDay: 100,
      durationDays: 30,
      startLocalDate: '2026-11-02',
      totalReps: 3_000,
      remainingReps: 3_000,
      completedDays: 0,
    });
  });
});

describe('ProgressService.handleWorkoutLogged', () => {
  it('ignores a replayed event', async () => {
    const { service, progress } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-1' }));
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-1', reps: 1_000 }));
    const state = await service.getProgress('u1');
    expect(state.xp).toBe(5);
    expect(progress.processed.size).toBe(1);
  });

  it('counts XP for a push-up event and reports level progression', async () => {
    const { service } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-1', reps: 100 }));
    const state = await service.getProgress('u1');
    expect(state.xp).toBe(10);
    expect(state.level).toBe(1);
  });

  it('awards the daily-target bonus once per target hit day', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-1', reps: 50, loggedAt: '2026-11-02T00:00:00' })
    );
    const partway = await service.getProgress('u1');
    expect(partway.dailyTarget?.remainingReps).toBe(2_950);
    expect(partway.dailyTarget?.completedDays).toBe(0);
    expect(partway.streakDays).toBe(0);
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-2', reps: 60, loggedAt: '2026-11-02T00:00:00' })
    );
    const state = await service.getProgress('u1');
    expect(state.dailyTarget?.remainingReps).toBe(2_890);
    expect(state.dailyTarget?.completedDays).toBe(1);
    expect(state.streakDays).toBe(1);
    expect(state.xp).toBe(5 + 6 + 50);
  });

  it('emits streak.broken.v1 and resets the streak on a missed day', async () => {
    const { service, events } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-1', reps: 100, loggedAt: '2026-11-02T00:00:00' })
    );
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-2', reps: 100, loggedAt: '2026-11-05T00:00:00' })
    );
    const state = await service.getProgress('u1');
    expect(state.streakDays).toBe(1);
    const broken = events.events.find((e) => e.detailType === 'streak.broken.v1');
    expect(broken?.detail['previousStreakDays']).toBe(1);
    expect(broken?.detail['missedDays']).toBe(2);
  });

  it('emits streak.frozen.v1 when a freeze covers the missed day', async () => {
    const { service, events } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    await service.grantFreezes('u1', 2);
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-1', reps: 100, loggedAt: '2026-11-02T00:00:00' })
    );
    await service.handleWorkoutLogged(
      pushup({ eventId: 'ev-2', reps: 100, loggedAt: '2026-11-04T00:00:00' })
    );
    const state = await service.getProgress('u1');
    expect(state.streakDays).toBe(3);
    expect(state.freezeBalance).toBe(1);
    const frozen = events.events.find((e) => e.detailType === 'streak.frozen.v1');
    expect(frozen?.detail['remainingFreezes']).toBe(1);
    expect(frozen?.detail['streakDaysAfter']).toBe(3);
  });

  it('emits progress.level_up.v1 when the user crosses a level', async () => {
    const { service, events } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    for (let i = 0; i < 7; i += 1) {
      const date = `2026-11-${(2 + i).toString().padStart(2, '0')}T00:00:00`;
      await service.handleWorkoutLogged(pushup({ eventId: `ev-${i}`, reps: 100, loggedAt: date }));
    }
    const state = await service.getProgress('u1');
    expect(state.xp).toBeGreaterThanOrEqual(400);
    const levelUp = events.events.find((e) => e.detailType === 'progress.level_up.v1');
    expect(levelUp).toBeDefined();
    expect(levelUp?.detail['newLevel']).toBe(2);
  });

  it('counts a resistance set as an active day for the streak even without a target', async () => {
    const { service } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleWorkoutLogged({
      eventId: 'ev-1',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000003',
      loggedAt: '2026-11-02T00:00:00',
      exerciseId: 'bench-press',
      kind: 'set',
      reps: 8,
      weightKg: 60,
    });
    const state = await service.getProgress('u1');
    expect(state.streakDays).toBe(1);
    expect(state.xp).toBe(10);
  });

  it('respects the user time zone when deciding the local date', async () => {
    const { service, progress } = buildProgressService();
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-1', loggedAt: '2026-11-01T13:30:00' }));
    const summaries = Array.from(progress.summaries.keys());
    expect(summaries).toContain('u1#2026-11-02');
  });
});

describe('ProgressService.grantFreezes', () => {
  it('caps the balance at the global maximum', async () => {
    const { service } = buildProgressService();
    await service.grantFreezes('u1', 5);
    const state = await service.getProgress('u1');
    expect(state.freezeBalance).toBe(2);
  });
});

describe('ProgressService.getToday', () => {
  it('returns null target fields for a fresh user with no target set', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    const today = await service.getToday('u1');
    expect(today.repsPerDay).toBeNull();
    expect(today.remainingToday).toBeNull();
    expect(today.repsToday).toBe(0);
    expect(today.countedToday).toBe(false);
    expect(today.localDate).toBe('2026-11-02');
    expect(today.effectiveStreakDays).toBe(0);
    expect(today.freezeBalance).toBe(0);
  });

  it('reports reps toward the active target and remaining reps for today', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 100, durationDays: 30 });
    await service.handleWorkoutLogged({
      eventId: 'ev-1',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000001',
      loggedAt: '2026-11-01T13:30:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 60,
    });
    const today = await service.getToday('u1');
    expect(today.repsToday).toBe(60);
    expect(today.repsPerDay).toBe(100);
    expect(today.remainingToday).toBe(40);
    expect(today.countedToday).toBe(false);
  });

  it('clamps remainingToday to 0 when the user overshoots the target', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 50, durationDays: 10 });
    await service.handleWorkoutLogged({
      eventId: 'ev-1',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000001',
      loggedAt: '2026-11-01T13:30:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 80,
    });
    const today = await service.getToday('u1');
    expect(today.remainingToday).toBe(0);
    expect(today.countedToday).toBe(true);
  });

  it('returns null target fields when the active target has ended', async () => {
    const { service, clock } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.setDailyTarget('u1', { repsPerDay: 50, durationDays: 3 });
    clock.current = '2026-11-09T22:00:00';
    const today = await service.getToday('u1');
    expect(today.repsPerDay).toBeNull();
    expect(today.remainingToday).toBeNull();
  });

  it('reports countedToday for a non-target activity even without a target', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleWorkoutLogged({
      eventId: 'ev-1',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000001',
      loggedAt: '2026-11-01T13:30:00',
      exerciseId: 'bench-press',
      kind: 'set',
      reps: 8,
      weightKg: 60,
    });
    const today = await service.getToday('u1');
    expect(today.repsToday).toBe(0);
    expect(today.countedToday).toBe(true);
    expect(today.effectiveStreakDays).toBe(1);
  });

  it('uses the user time zone when deciding the local date', async () => {
    const { service, clock } = buildProgressService({ now: '2026-11-01T13:30:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    const today = await service.getToday('u1');
    expect(today.localDate).toBe('2026-11-02');
    clock.current = '2026-11-01T12:30:00';
    const todayUtc = await service.getToday('u1');
    expect(todayUtc.localDate).toBe('2026-11-01');
  });
});

describe('ProgressService quest consumers', () => {
  it('handleQuestDayCompleted adds the bonus and extends the streak once', async () => {
    const { service, progress } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleQuestDayCompleted(
      {
        eventId: '00000000-0000-4000-8000-000000000011',
        userId: 'u1',
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-1',
        localDate: '2026-11-02',
        bonusGains: 20,
        occurredAt: '2026-11-02T00:00:00',
      },
      'gym.quests'
    );
    const state = await service.getProgress('u1');
    expect(state.xp).toBe(20);
    expect(state.streakDays).toBe(1);
    expect(progress.summaries.get('u1#2026-11-02')?.activityCount).toBe(1);
  });

  it('handleQuestDayCompleted is idempotent on eventId', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    const event = {
      eventId: '00000000-0000-4000-8000-000000000012',
      userId: 'u1',
      questLineId: 'school',
      stageId: 'primary',
      gradeId: 'year-1',
      localDate: '2026-11-02',
      bonusGains: 20,
      occurredAt: '2026-11-02T00:00:00',
    };
    await service.handleQuestDayCompleted(event, 'gym.quests');
    await service.handleQuestDayCompleted(event, 'gym.quests');
    const state = await service.getProgress('u1');
    expect(state.xp).toBe(20);
  });

  it('handleQuestDayCompleted refuses events from a foreign source', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await expect(
      service.handleQuestDayCompleted(
        {
          eventId: '00000000-0000-4000-8000-000000000013',
          userId: 'u1',
          questLineId: 'school',
          stageId: 'primary',
          gradeId: 'year-1',
          localDate: '2026-11-02',
          bonusGains: 20,
          occurredAt: '2026-11-02T00:00:00',
        },
        'gym.someone-else'
      )
    ).rejects.toThrowError(/untrusted source/);
  });

  it('an old-date day-completed event does not move the streak backwards', async () => {
    const { service } = buildProgressService({ now: '2026-11-05T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleQuestDayCompleted(
      {
        eventId: '00000000-0000-4000-8000-000000000020',
        userId: 'u1',
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-1',
        localDate: '2026-11-05',
        bonusGains: 20,
        occurredAt: '2026-11-05T00:00:00',
      },
      'gym.quests'
    );
    const before = await service.getProgress('u1');
    expect(before.lastActiveLocalDate).toBe('2026-11-05');
    await service.handleQuestDayCompleted(
      {
        eventId: '00000000-0000-4000-8000-000000000021',
        userId: 'u1',
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-1',
        localDate: '2026-11-03',
        bonusGains: 20,
        occurredAt: '2026-11-05T00:00:00',
      },
      'gym.quests'
    );
    const after = await service.getProgress('u1');
    expect(after.lastActiveLocalDate).toBe('2026-11-05');
    expect(after.streakDays).toBe(before.streakDays);
  });

  it('handleQuestWeekCompleted grants freezes capped at two', async () => {
    const { service } = buildProgressService({ now: '2026-11-02T00:00:00' });
    await service.setTimeZone('u1', 'Australia/Sydney');
    await service.handleQuestWeekCompleted(
      {
        eventId: '00000000-0000-4000-8000-000000000030',
        userId: 'u1',
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-1',
        weekStartLocalDate: '2026-10-27',
        freezesGranted: 2,
        occurredAt: '2026-11-02T00:00:00',
      },
      'gym.quests'
    );
    await service.handleQuestWeekCompleted(
      {
        eventId: '00000000-0000-4000-8000-000000000031',
        userId: 'u1',
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-1',
        weekStartLocalDate: '2026-11-03',
        freezesGranted: 2,
        occurredAt: '2026-11-02T00:00:00',
      },
      'gym.quests'
    );
    const state = await service.getProgress('u1');
    expect(state.freezeBalance).toBe(2);
  });
});

describe('ProgressService atomic writes', () => {
  it('converges with no lost gains when two events race', async () => {
    const { service, progress } = buildProgressService({
      now: '2026-11-02T00:00:00',
    });
    await service.setTimeZone('u1', 'Australia/Sydney');
    // Simulate another in-flight event that bumps the state version
    // during the first attempt of ev-1. The service should see the
    // conflict, re-read and commit cleanly. Both events then land.
    let injected = false;
    progress.setBeforeApply((write) => {
      if (write.state.userId !== 'u1' || injected) return;
      const stored = progress.state.get('u1');
      if (stored !== undefined) {
        progress.state.set('u1', {
          ...stored,
          xp: stored.xp + 7,
          version: stored.version + 1,
        });
        injected = true;
      }
    });
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-1', reps: 50 }));
    progress.setBeforeApply(null);
    await service.handleWorkoutLogged(pushup({ eventId: 'ev-2', reps: 50 }));
    const state = await service.getProgress('u1');
    // ev-1 earns 5 XP (50 reps at 1 XP per 10), the injected concurrent
    // write added 7, ev-2 earns another 5. Nothing gets overwritten.
    expect(state.xp).toBe(5 + 7 + 5);
    expect(progress.processed.size).toBe(2);
  });

  it('republishes stored events on retry when publish fails after commit', async () => {
    // Seed state at XP 395 so one 50-rep event crosses level 2 at
    // 400 XP and generates a progress.level_up.v1 payload.
    const { service, progress, events } = buildProgressService({
      now: '2026-11-02T00:00:00',
    });
    await service.setTimeZone('u1', 'Australia/Sydney');
    const seeded = progress.state.get('u1');
    if (seeded === undefined) throw new Error('precondition: seed row missing');
    progress.state.set('u1', { ...seeded, xp: 395, version: seeded.version });
    let publishCalls = 0;
    const origPublish = events.publish.bind(events);
    events.publish = async (detailType, detail) => {
      publishCalls += 1;
      if (publishCalls === 1) {
        throw new Error('simulated EventBridge timeout');
      }
      await origPublish(detailType, detail);
    };
    const event = pushup({ eventId: 'ev-publish-fail', reps: 50 });
    await expect(service.handleWorkoutLogged(event)).rejects.toThrow(/simulated/);
    expect(progress.processed.size).toBe(1);
    const stored = progress.processed.get(event.eventId) ?? [];
    const storedIds = stored.map((e) => e.eventId);
    expect(storedIds.length).toBeGreaterThanOrEqual(1);
    // State mutations committed in the same transaction as the
    // processed-event claim before publish was attempted.
    const afterFail = progress.state.get('u1');
    expect(afterFail?.xp).toBe(400);
    expect(afterFail?.level).toBe(2);
    await service.handleWorkoutLogged(event);
    const published = events.events.map((e) => String((e.detail as { eventId?: unknown }).eventId));
    for (const id of storedIds) {
      expect(published).toContain(id);
    }
    // The retry must NOT double-mutate state.
    const after = progress.state.get('u1');
    expect(after?.xp).toBe(400);
  });
});
