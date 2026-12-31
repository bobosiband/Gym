import { describe, expect, it } from 'vitest';

import type { QuestLine } from '../../services/quests/src/catalogue/QuestLineCatalogue.js';
import { QuestLineCatalogue } from '../../services/quests/src/catalogue/QuestLineCatalogue.js';
import { DefaultQuestLineCatalogueFactory } from '../../services/quests/src/catalogue/DefaultQuestLineCatalogueFactory.js';
import { SCHOOL_LINE } from '../../services/quests/src/catalogue/data/schoolLine.js';

function schoolCopy(mutate: (line: QuestLine) => QuestLine): QuestLine[] {
  return [
    mutate(
      JSON.parse(JSON.stringify(SCHOOL_LINE)) as QuestLine
    ),
  ];
}

describe('QuestLineCatalogue validate', () => {
  it('accepts the shipped School line', () => {
    expect(() => DefaultQuestLineCatalogueFactory.create()).not.toThrow();
  });

  it('rejects a duplicate stage id inside a line', () => {
    const lines = schoolCopy((line) => {
      line.stages[1]!.id = line.stages[0]!.id;
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/duplicate stage id/);
  });

  it('rejects a stage pointing at an unknown next stage', () => {
    const lines = schoolCopy((line) => {
      line.stages[0]!.nextStageIds = ['does-not-exist'];
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/unknown next stage/);
  });

  it('rejects a cycle between stages', () => {
    const lines = schoolCopy((line) => {
      line.stages[0]!.nextStageIds = [line.stages[0]!.id];
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/cycle/);
  });

  it('rejects a stage with no grades', () => {
    const lines = schoolCopy((line) => {
      line.stages[0]!.grades = [];
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/no grades/);
  });

  it('rejects a grade with zero daily work', () => {
    const lines = schoolCopy((line) => {
      line.stages[0]!.grades[0] = {
        id: 'zero',
        title: 'Zero',
        dailyPushups: 0,
        dailySets: 0,
      };
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/zero daily work/);
  });

  it('rejects a daysPerWeek below 1', () => {
    const lines = schoolCopy((line) => {
      line.stages[0]!.daysPerWeek = 0;
      return line;
    });
    expect(() => QuestLineCatalogue.validate(lines)).toThrow(/daysPerWeek/);
  });

  it('accepts a second line that extends the first', () => {
    const extra: QuestLine = {
      id: 'school-extra',
      title: 'Second line',
      stages: [
        {
          id: 'only',
          title: 'Only',
          daysPerWeek: 3,
          dailyBonusGains: 10,
          badgeId: 'stage-only',
          graduation: false,
          nextStageIds: [],
          grades: [{ id: 'only-g', title: 'Only grade', dailyPushups: 5, dailySets: 1 }],
        },
      ],
    };
    expect(() => QuestLineCatalogue.validate([SCHOOL_LINE, extra])).not.toThrow();
  });
});
