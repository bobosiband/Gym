import { describe, expect, it } from 'vitest';

import { DayRule } from '../../services/quests/src/rules/DayRule.js';

const KINDERGARTEN = { dailyPushups: 10, dailySets: 2 } as const;

describe('DayRule.isFinished', () => {
  it('passes with only push-ups at the target', () => {
    expect(DayRule.isFinished({ pushups: 10, sets: 0 }, KINDERGARTEN)).toBe(true);
    expect(DayRule.isFinished({ pushups: 9, sets: 0 }, KINDERGARTEN)).toBe(false);
  });

  it('passes with only gym sets at the target', () => {
    expect(DayRule.isFinished({ pushups: 0, sets: 2 }, KINDERGARTEN)).toBe(true);
    expect(DayRule.isFinished({ pushups: 0, sets: 1 }, KINDERGARTEN)).toBe(false);
  });

  it('passes with an exact half-and-half mix', () => {
    // 5 push-ups + 1 set is exactly half each in the kindergarten grade.
    expect(DayRule.isFinished({ pushups: 5, sets: 1 }, KINDERGARTEN)).toBe(true);
  });

  it('fails one rep short on either side', () => {
    expect(DayRule.isFinished({ pushups: 4, sets: 1 }, KINDERGARTEN)).toBe(false);
    expect(DayRule.isFinished({ pushups: 5, sets: 0 }, KINDERGARTEN)).toBe(false);
  });

  it('works for higher grades too', () => {
    const uniYear3 = { dailyPushups: 100, dailySets: 12 };
    expect(DayRule.isFinished({ pushups: 50, sets: 6 }, uniYear3)).toBe(true);
    expect(DayRule.isFinished({ pushups: 50, sets: 5 }, uniYear3)).toBe(false);
  });
});
