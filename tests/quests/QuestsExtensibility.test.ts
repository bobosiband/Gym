import { describe, expect, it } from 'vitest';

import type { QuestLine } from '../../services/quests/src/catalogue/QuestLineCatalogue.js';
import { QuestLineCatalogue } from '../../services/quests/src/catalogue/QuestLineCatalogue.js';

import { buildQuestsService } from './support/buildQuestsService.js';

/**
 * The owner's brief requires that new stages (a master's and a PhD
 * after the bachelor's), a fork (two different degrees after high
 * school), and whole new lines can be added without editing any
 * rule class. All three tests below use test-only data and verify
 * the engine accepts the shapes and promotes correctly.
 */

async function finishDay(
  svc: ReturnType<typeof buildQuestsService>,
  opts: {
    userId: string;
    eventId: string;
    day: string;
    pushups: number;
  }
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

const MINI_LINE_WITH_MASTERS_AND_PHD: QuestLine = {
  id: 'school',
  title: 'School',
  stages: [
    {
      id: 'bachelor',
      title: "Bachelor's degree",
      daysPerWeek: 2,
      dailyBonusGains: 40,
      badgeId: 'stage-bachelor',
      graduation: true,
      nextStageIds: ['masters'],
      grades: [{ id: 'uni-final', title: 'Final year', dailyPushups: 10, dailySets: 2 }],
    },
    {
      id: 'masters',
      title: "Master's degree",
      daysPerWeek: 2,
      dailyBonusGains: 50,
      badgeId: 'stage-masters',
      graduation: true,
      nextStageIds: ['phd'],
      grades: [{ id: 'masters-y1', title: 'Year 1', dailyPushups: 10, dailySets: 2 }],
    },
    {
      id: 'phd',
      title: 'PhD',
      daysPerWeek: 2,
      dailyBonusGains: 60,
      badgeId: 'stage-phd',
      graduation: true,
      nextStageIds: [],
      grades: [{ id: 'phd-y1', title: 'Year 1', dailyPushups: 10, dailySets: 2 }],
    },
  ],
};

const MINI_LINE_WITH_FORK: QuestLine = {
  id: 'school',
  title: 'School',
  stages: [
    {
      id: 'high-school',
      title: 'High school',
      daysPerWeek: 2,
      dailyBonusGains: 30,
      badgeId: 'stage-high-school',
      graduation: false,
      nextStageIds: ['bachelor-arts', 'bachelor-science'],
      grades: [{ id: 'year-12', title: 'Year 12', dailyPushups: 10, dailySets: 2 }],
    },
    {
      id: 'bachelor-arts',
      title: 'Bachelor of Arts',
      daysPerWeek: 2,
      dailyBonusGains: 40,
      badgeId: 'stage-ba',
      graduation: true,
      nextStageIds: [],
      grades: [{ id: 'ba-y1', title: 'Year 1', dailyPushups: 10, dailySets: 2 }],
    },
    {
      id: 'bachelor-science',
      title: 'Bachelor of Science',
      daysPerWeek: 2,
      dailyBonusGains: 40,
      badgeId: 'stage-bsc',
      graduation: true,
      nextStageIds: [],
      grades: [{ id: 'bsc-y1', title: 'Year 1', dailyPushups: 10, dailySets: 2 }],
    },
  ],
};

const SECOND_LINE: QuestLine = {
  id: 'athlete',
  title: 'Athlete path',
  stages: [
    {
      id: 'rookie',
      title: 'Rookie',
      daysPerWeek: 2,
      dailyBonusGains: 15,
      badgeId: 'stage-rookie',
      graduation: false,
      nextStageIds: ['pro'],
      grades: [{ id: 'rookie-1', title: 'Rookie 1', dailyPushups: 12, dailySets: 2 }],
    },
    {
      id: 'pro',
      title: 'Pro',
      daysPerWeek: 2,
      dailyBonusGains: 25,
      badgeId: 'stage-pro',
      graduation: true,
      nextStageIds: [],
      grades: [{ id: 'pro-1', title: 'Pro 1', dailyPushups: 15, dailySets: 3 }],
    },
  ],
};

describe('QuestsService extensibility (no rule changes)', () => {
  it('finishes a bachelor then a master and leaves the user on the PhD first grade', async () => {
    const catalogue = new QuestLineCatalogue([MINI_LINE_WITH_MASTERS_AND_PHD]);
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC', catalogue });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'bachelor',
      gradeId: 'uni-final',
    });
    // Week 1
    await finishDay(svc, { userId: 'u1', eventId: 'b1', day: '2027-02-01', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'b2', day: '2027-02-02', pushups: 10 });
    // Week 2
    await finishDay(svc, { userId: 'u1', eventId: 'b3', day: '2027-02-08', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'b4', day: '2027-02-09', pushups: 10 });
    let line = svc.repo.lines.get('u1#school');
    expect(line?.stageId).toBe('masters');
    expect(line?.gradeId).toBe('masters-y1');
    expect(line?.stagesCompleted).toContain('school:bachelor');
    // Master's also auto-advances to PhD when finished.
    await finishDay(svc, { userId: 'u1', eventId: 'm1', day: '2027-02-10', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'm2', day: '2027-02-11', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'm3', day: '2027-02-16', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'm4', day: '2027-02-17', pushups: 10 });
    line = svc.repo.lines.get('u1#school');
    expect(line?.stageId).toBe('phd');
    expect(line?.gradeId).toBe('phd-y1');
    expect(line?.stagesCompleted).toContain('school:masters');
    const stageEvents = svc.events.events.filter(
      (e) => e.detailType === 'quest.stage_completed.v1'
    );
    const stageIds = stageEvents.map((e) => String((e.detail as { stageId: string }).stageId));
    expect(stageIds).toContain('bachelor');
    expect(stageIds).toContain('masters');
  });

  it('finishing a stage with two next stages leaves the user in choosing state', async () => {
    const catalogue = new QuestLineCatalogue([MINI_LINE_WITH_FORK]);
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC', catalogue });
    await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'high-school',
      gradeId: 'year-12',
    });
    await finishDay(svc, { userId: 'u1', eventId: 'h1', day: '2027-02-01', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'h2', day: '2027-02-02', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'h3', day: '2027-02-08', pushups: 10 });
    await finishDay(svc, { userId: 'u1', eventId: 'h4', day: '2027-02-09', pushups: 10 });
    const line = svc.repo.lines.get('u1#school');
    expect(line?.stageId).toBe('high-school');
    expect(line?.stagesCompleted).toContain('school:high-school');
    const me = await svc.service.getMe('u1');
    expect(me.status).toBe('choosingNextStage');
    expect(me.nextStageChoices).toEqual(['bachelor-arts', 'bachelor-science']);
    // Picking one lands the user on its first grade.
    const next = await svc.service.setPosition('u1', {
      questLineId: 'school',
      stageId: 'bachelor-science',
      gradeId: 'bsc-y1',
    });
    expect(next.stageId).toBe('bachelor-science');
    expect(next.gradeId).toBe('bsc-y1');
  });

  it('accepts a second quest line alongside the first', async () => {
    const schoolLight: QuestLine = {
      id: 'school',
      title: 'School',
      stages: [
        {
          id: 'kindergarten',
          title: 'Kindergarten',
          daysPerWeek: 2,
          dailyBonusGains: 10,
          badgeId: 'stage-kindergarten',
          graduation: false,
          nextStageIds: [],
          grades: [{ id: 'kg', title: 'KG', dailyPushups: 10, dailySets: 2 }],
        },
      ],
    };
    const catalogue = new QuestLineCatalogue([schoolLight, SECOND_LINE]);
    const svc = buildQuestsService({ now: '2027-02-01T12:00:00', zone: 'UTC', catalogue });
    const linesResponse = await svc.service.getLines();
    expect(linesResponse.lines.map((l) => l.id).sort()).toEqual(['athlete', 'school']);
    await svc.service.setPosition('u1', {
      questLineId: 'athlete',
      stageId: 'rookie',
      gradeId: 'rookie-1',
    });
    const me = await svc.service.getMe('u1');
    expect(me.questLineId).toBe('athlete');
    expect(me.stageId).toBe('rookie');
  });
});
