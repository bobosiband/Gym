import type { QuestLine } from '../QuestLineCatalogue.js';

/**
 * The School quest line: kindergarten through a bachelor's degree.
 *
 * Numbers are the starting values the owner set in the overnight
 * brief. The whole line is one flat data file so a tuning pass is
 * a single-line edit per value.
 *
 * Adding a second degree, a master's or a PhD is one more stage
 * object below plus a matching `nextStageIds` edit. See
 * `services/quests/README.md` for the step by step.
 */
export const SCHOOL_LINE: QuestLine = {
  id: 'school',
  title: 'School',
  stages: [
    {
      id: 'kindergarten',
      title: 'Kindergarten',
      daysPerWeek: 3,
      dailyBonusGains: 10,
      badgeId: 'stage-kindergarten',
      graduation: false,
      nextStageIds: ['primary'],
      grades: [
        { id: 'kindergarten', title: 'Kindergarten', dailyPushups: 10, dailySets: 2 },
      ],
    },
    {
      id: 'primary',
      title: 'Primary school',
      daysPerWeek: 3,
      dailyBonusGains: 20,
      badgeId: 'stage-primary',
      graduation: false,
      nextStageIds: ['high-school'],
      grades: [
        { id: 'year-1', title: 'Year 1', dailyPushups: 15, dailySets: 3 },
        { id: 'year-2', title: 'Year 2', dailyPushups: 20, dailySets: 3 },
        { id: 'year-3', title: 'Year 3', dailyPushups: 25, dailySets: 4 },
        { id: 'year-4', title: 'Year 4', dailyPushups: 30, dailySets: 4 },
        { id: 'year-5', title: 'Year 5', dailyPushups: 35, dailySets: 5 },
        { id: 'year-6', title: 'Year 6', dailyPushups: 40, dailySets: 5 },
      ],
    },
    {
      id: 'high-school',
      title: 'High school',
      daysPerWeek: 4,
      dailyBonusGains: 30,
      badgeId: 'stage-high-school',
      graduation: false,
      nextStageIds: ['bachelor'],
      grades: [
        { id: 'year-7', title: 'Year 7', dailyPushups: 45, dailySets: 6 },
        { id: 'year-8', title: 'Year 8', dailyPushups: 50, dailySets: 6 },
        { id: 'year-9', title: 'Year 9', dailyPushups: 55, dailySets: 7 },
        { id: 'year-10', title: 'Year 10', dailyPushups: 60, dailySets: 7 },
        { id: 'year-11', title: 'Year 11', dailyPushups: 65, dailySets: 8 },
        { id: 'year-12', title: 'Year 12', dailyPushups: 70, dailySets: 8 },
      ],
    },
    {
      id: 'bachelor',
      title: "Bachelor's degree",
      daysPerWeek: 5,
      dailyBonusGains: 40,
      badgeId: 'stage-bachelor',
      graduation: true,
      nextStageIds: [],
      grades: [
        { id: 'uni-1', title: 'Year 1', dailyPushups: 80, dailySets: 9 },
        { id: 'uni-2', title: 'Year 2', dailyPushups: 90, dailySets: 10 },
        { id: 'uni-3', title: 'Year 3', dailyPushups: 100, dailySets: 12 },
      ],
    },
  ],
};
