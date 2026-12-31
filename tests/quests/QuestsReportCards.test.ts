import { describe, expect, it } from 'vitest';

import { buildQuestsService } from './support/buildQuestsService.js';

/**
 * Stage completion writes an immutable report card. A replayed
 * event does not duplicate the card.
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

describe('QuestsService report cards', () => {
  it('starts with an empty list', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    const cards = await svc.service.listReportCards('u-empty');
    expect(cards.reportCards).toHaveLength(0);
  });

  it('writes one report card when the user finishes a stage', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d1', day: '2027-02-01', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d2', day: '2027-02-02', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d3', day: '2027-02-03', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d1', day: '2027-02-08', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d2', day: '2027-02-09', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d3', day: '2027-02-10', pushups: 10 });
    const cards = await svc.service.listReportCards('u1');
    expect(cards.reportCards).toHaveLength(1);
    expect(cards.reportCards[0]?.stageId).toBe('kindergarten');
    expect(cards.reportCards[0]?.graduation).toBe(false);
    expect(cards.reportCards[0]?.gradesCompleted).toEqual(['kindergarten']);
  });

  it('a replayed stage event does not create a second card', async () => {
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC' });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'kindergarten',
      gradeId: 'kindergarten',
    });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d1', day: '2027-02-01', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d2', day: '2027-02-02', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w1d3', day: '2027-02-03', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d1', day: '2027-02-08', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d2', day: '2027-02-09', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'w2d3', day: '2027-02-10', pushups: 10 });
    // Replay the last event.
    await finishDay(svc, { userId: 'u1', eventId: 'w2d3', day: '2027-02-10', pushups: 10 });
    const cards = await svc.service.listReportCards('u1');
    expect(cards.reportCards).toHaveLength(1);
  });
});
