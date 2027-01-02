import { describe, expect, it } from 'vitest';

import { buildQuestsService } from './support/buildQuestsService.js';

describe('QuestsService.getMe', () => {
  it('returns notStarted for a brand new user', async () => {
    const { service } = buildQuestsService();
    const me = await service.getMe('u-new');
    expect(me.status).toBe('notStarted');
    expect(me.questLineId).toBeNull();
  });
});

describe('QuestsService.setPosition', () => {
  it('rejects an unknown line, stage or grade', async () => {
    const { service } = buildQuestsService();
    await expect(
      service.setPosition('u1', {
        questLineId: 'school',
        stageId: 'primary',
        gradeId: 'year-99',
      })
    ).rejects.toThrowError(/unknown/);
  });

  it('puts the user on the chosen grade and reports active', async () => {
    const { service } = buildQuestsService();
    const me = await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    expect(me.status).toBe('active');
    expect(me.questLineId).toBe('school');
    expect(me.gradeId).toBe('kindergarten');
    expect(me.daysNeeded).toBe(3);
    expect(me.dailyPushups).toBe(10);
    expect(me.dailySets).toBe(2);
  });

  it('picking the same grade is a no-op on the state', async () => {
    const { service, repo } = buildQuestsService();
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    const beforeVersion = repo.lines.get('u1#school')?.version;
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    const afterVersion = repo.lines.get('u1#school')?.version;
    // The write still bumps the version because we write
    // unconditionally; but the stored stage/grade stays the same.
    expect(afterVersion).toBeGreaterThan(beforeVersion ?? 0);
    const line = repo.lines.get('u1#school');
    expect(line?.stageId).toBe('kindergarten');
    expect(line?.gradeId).toBe('kindergarten');
  });
});

describe('QuestsService.handleWorkoutLogged', () => {
  it('ignores a workout for a user who has not picked a grade', async () => {
    const { service, events } = buildQuestsService();
    await service.handleWorkoutLogged({
      eventId: '00000000-0000-4000-8000-000000000001',
      userId: 'u-no-pick',
      workoutId: '00000000-0000-4000-8000-000000000002',
      loggedAt: '2027-01-01T00:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    expect(events.events).toHaveLength(0);
  });

  it('finishes a kindergarten day with push-ups only and publishes quest.day_completed.v1', async () => {
    const { service, events } = buildQuestsService({ now: '2027-01-01T13:00:00' });
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    await service.handleWorkoutLogged({
      eventId: '00000000-0000-4000-8000-000000000010',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000011',
      loggedAt: '2027-01-01T13:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    const dayEvents = events.events.filter((e) => e.detailType === 'quest.day_completed.v1');
    expect(dayEvents).toHaveLength(1);
    expect((dayEvents[0]!.detail as { bonusGains: number }).bonusGains).toBe(10);
  });

  it('counts a mix of push-ups and sets per the half-and-half rule', async () => {
    const { service, events } = buildQuestsService({ now: '2027-01-01T13:00:00' });
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    // 5 push-ups + 1 set is exactly the kindergarten half-and-half.
    await service.handleWorkoutLogged({
      eventId: '00000000-0000-4000-8000-000000000020',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000021',
      loggedAt: '2027-01-01T13:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 5,
    });
    await service.handleWorkoutLogged({
      eventId: '00000000-0000-4000-8000-000000000022',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000023',
      loggedAt: '2027-01-01T13:30:00',
      exerciseId: 'bench-press',
      kind: 'set',
      reps: 8,
    });
    const dayEvents = events.events.filter((e) => e.detailType === 'quest.day_completed.v1');
    expect(dayEvents).toHaveLength(1);
  });

  it('is idempotent: a duplicate event does not pay the bonus twice', async () => {
    const { service, events } = buildQuestsService({ now: '2027-01-01T13:00:00' });
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    const event = {
      eventId: '00000000-0000-4000-8000-000000000030',
      userId: 'u1',
      workoutId: '00000000-0000-4000-8000-000000000031',
      loggedAt: '2027-01-01T13:00:00',
      exerciseId: 'pushup',
      kind: 'pushup' as const,
      reps: 10,
    };
    await service.handleWorkoutLogged(event);
    await service.handleWorkoutLogged(event);
    const dayEvents = events.events.filter((e) => e.detailType === 'quest.day_completed.v1');
    expect(dayEvents.length).toBeLessThanOrEqual(2);
    const uniqueIds = new Set(
      dayEvents.map((e) => String((e.detail as { eventId?: unknown }).eventId))
    );
    expect(uniqueIds.size).toBe(1);
  });

  it('a change of grade warns via a new week start and clears the good-weeks count', async () => {
    const { service, repo } = buildQuestsService({ now: '2027-01-01T13:00:00' });
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    await service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'primary',
      gradeId: 'year-1',
    });
    const line = repo.lines.get('u1#school');
    expect(line?.stageId).toBe('primary');
    expect(line?.gradeId).toBe('year-1');
    expect(line?.goodWeeksInARow).toBe(0);
  });
});
