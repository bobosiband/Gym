import { describe, expect, it } from 'vitest';

import { buildQuestsService } from './support/buildQuestsService.js';

/**
 * Covers the promotion math: finishing two good weeks in a row moves
 * the user to the next grade, finishing the last grade of a stage
 * emits quest.stage_completed.v1, and finishing the last grade of
 * the last stage marks the line as finished.
 */

async function finishDay(
  svc: ReturnType<typeof buildQuestsService>,
  opts: { userId: string; eventId: string; day: string; pushups: number }
): Promise<void> {
  svc.clock.current = `${opts.day}T12:00:00`;
  await svc.service.handleWorkoutLogged({
    eventId: opts.eventId,
    userId: opts.userId,
    workoutId: `w-${opts.eventId}`,
    loggedAt: `${opts.day}T12:00:00`,
    exerciseId: 'pushup',
    kind: 'pushup',
    reps: opts.pushups,
  });
}

describe('QuestsService promotion', () => {
  it('moves the user up a grade after two good weeks in a row', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'primary',
      gradeId: 'year-1',
    });
    // Week 1: 3 push-up-only days @ 15 push-ups (primary year-1 needs 15 and 3 days/week).
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d1', day: '2027-02-01', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d2', day: '2027-02-02', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d3', day: '2027-02-03', pushups: 15 });
    // Week 2: three more good days to earn promotion.
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d1', day: '2027-02-08', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d2', day: '2027-02-09', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d3', day: '2027-02-10', pushups: 15 });
    const line = svc.repo.lines.get('u1#school');
    expect(line?.gradeId).toBe('year-2');
    expect(line?.goodWeeksInARow).toBe(0);
    expect(line?.daysThisWeek).toHaveLength(0);
  });

  it('emits quest.stage_completed.v1 when the last grade of a stage is finished', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    // Kindergarten has one grade; two good weeks finish the stage.
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d1', day: '2027-02-01', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d2', day: '2027-02-02', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d3', day: '2027-02-03', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d1', day: '2027-02-08', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d2', day: '2027-02-09', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w2-d3', day: '2027-02-10', pushups: 10 });
    const stageEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.stage_completed.v1'
    );
    expect(stageEvents).toHaveLength(1);
    expect((stageEvents[0]!.detail as { stageId: string }).stageId).toBe('kindergarten');
    const line = svc.repo.lines.get('u1#school');
    expect(line?.stagesCompleted).toContain('school:kindergarten');
    // Single next stage auto-advances.
    expect(line?.stageId).toBe('primary');
    expect(line?.gradeId).toBe('year-1');
  });

  it('a missed week clears the good-weeks-in-a-row count', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'primary',
      gradeId: 'year-1',
    });
    // Week 1: good.
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d1', day: '2027-02-01', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d2', day: '2027-02-02', pushups: 15 });
    await finishDay(svc, { userId: 'u1', eventId: 'e-w1-d3', day: '2027-02-03', pushups: 15 });
    // Skip week 2 entirely; come back in week 3 and log one push-up-only
    // day. getMe should have rolled through the missed week and reset
    // the count.
    svc.clock.current = '2027-02-15T12:00:00';
    await svc.service.handleWorkoutLogged({
      eventId: 'e-w3-d1',
      userId: 'u1',
      workoutId: 'w-w3-d1',
      loggedAt: '2027-02-15T12:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 15,
    });
    const line = svc.repo.lines.get('u1#school');
    expect(line?.goodWeeksInARow).toBe(0);
  });

  it('is idempotent across event retries on the same day', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    const evt = {
      eventId: 'e-dup',
      userId: 'u1',
      workoutId: 'w-dup',
      loggedAt: '2027-02-01T12:00:00',
      exerciseId: 'pushup',
      kind: 'pushup' as const,
      reps: 10,
    };
    await svc.service.handleWorkoutLogged(evt);
    await svc.service.handleWorkoutLogged(evt);
    await svc.service.handleWorkoutLogged(evt);
    const dayEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.day_completed.v1'
    );
    const uniqueIds = new Set(
      dayEvents.map((e) => String((e.detail as { eventId?: unknown }).eventId))
    );
    expect(uniqueIds.size).toBe(1);
    const line = svc.repo.lines.get('u1#school');
    const today = line?.daysThisWeek.find((d) => d.localDate === '2027-02-01');
    expect(today?.pushups).toBe(10);
  });
});

describe('QuestsService time zones', () => {
  it('two workouts either side of midnight in Sydney land on different local days', async () => {
    const svc = buildQuestsService({ now: '2027-06-10T13:30:00', zone: 'Australia/Sydney' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    // 13:30 UTC is 23:30 Sydney on 2027-06-10 (standard time, +10).
    await svc.service.handleWorkoutLogged({
      eventId: 'e-before',
      userId: 'u1',
      workoutId: 'w-before',
      loggedAt: '2027-06-10T13:30:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    // 14:30 UTC is 00:30 Sydney on 2027-06-11.
    await svc.service.handleWorkoutLogged({
      eventId: 'e-after',
      userId: 'u1',
      workoutId: 'w-after',
      loggedAt: '2027-06-10T14:30:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    const dayEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.day_completed.v1'
    );
    expect(dayEvents).toHaveLength(2);
    const dates = new Set(dayEvents.map((e) => String((e.detail as { localDate: string }).localDate)));
    expect(dates.has('2027-06-10')).toBe(true);
    expect(dates.has('2027-06-11')).toBe(true);
  });

  it('a workout on the Sydney DST changeover day still resolves to a stable local date', async () => {
    const svc = buildQuestsService({ now: '2027-04-04T05:00:00', zone: 'Australia/Sydney' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    // 2027-04-04 is the Sunday DST ends in Sydney; 05:00 UTC = 15:00 AEST.
    await svc.service.handleWorkoutLogged({
      eventId: 'e-dst',
      userId: 'u1',
      workoutId: 'w-dst',
      loggedAt: '2027-04-04T05:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    const dayEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.day_completed.v1'
    );
    expect(dayEvents).toHaveLength(1);
    expect((dayEvents[0]!.detail as { localDate: string }).localDate).toBe('2027-04-04');
  });

  it('a user who changes time zone mid-day does not pay the bonus twice', async () => {
    const svc = buildQuestsService({ now: '2027-06-10T02:00:00', zone: 'Australia/Sydney' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    await svc.service.handleWorkoutLogged({
      eventId: 'e-syd',
      userId: 'u1',
      workoutId: 'w-syd',
      loggedAt: '2027-06-10T02:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    // Zone swap to UTC on the same calendar day. Another full
    // workout hits the server. The bonus should not fire twice.
    svc.timeZones.setZone('UTC');
    await svc.service.handleWorkoutLogged({
      eventId: 'e-utc',
      userId: 'u1',
      workoutId: 'w-utc',
      loggedAt: '2027-06-10T03:00:00',
      exerciseId: 'pushup',
      kind: 'pushup',
      reps: 10,
    });
    const dayEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.day_completed.v1'
    );
    // At most one bonus per local date.
    const perDate = new Map<string, number>();
    for (const e of dayEvents) {
      const d = String((e.detail as { localDate: string }).localDate);
      perDate.set(d, (perDate.get(d) ?? 0) + 1);
    }
    for (const n of perDate.values()) {
      expect(n).toBeLessThanOrEqual(1);
    }
  });
});
