import { describe, expect, it } from 'vitest';

import { BADGE_CATALOGUE } from '../../services/achievements/src/badges/BadgeCatalogue.js';
import { DaysInARowBadgeRule } from '../../services/achievements/src/badges/DaysInARowBadgeRule.js';
import { DefaultBadgeRegistryFactory } from '../../services/achievements/src/badges/DefaultBadgeRegistryFactory.js';
import { LevelReachedBadgeRule } from '../../services/achievements/src/badges/LevelReachedBadgeRule.js';
import { StageCompletedBadgeRule } from '../../services/achievements/src/badges/StageCompletedBadgeRule.js';
import { TotalRepsBadgeRule } from '../../services/achievements/src/badges/TotalRepsBadgeRule.js';
import { WorkoutsLoggedBadgeRule } from '../../services/achievements/src/badges/WorkoutsLoggedBadgeRule.js';
import type { UserSnapshot } from '../../services/achievements/src/achievements/UserSnapshot.js';

function snapshot(partial: Partial<UserSnapshot>): UserSnapshot {
  return {
    userId: 'u1',
    totalWorkouts: 0,
    totalReps: 0,
    highestLevel: 1,
    activeDays: [],
    completedStages: [],
    updatedAt: '2026-11-02T00:00:00',
    ...partial,
  };
}

describe('TotalRepsBadgeRule', () => {
  const metadata = { badgeId: 'reps-500', name: 'n', description: 'd' };

  it('unlocks when totalReps reaches the threshold', () => {
    const rule = new TotalRepsBadgeRule(500, metadata);
    expect(rule.shouldUnlock(snapshot({ totalReps: 499 }))).toBe(false);
    expect(rule.shouldUnlock(snapshot({ totalReps: 500 }))).toBe(true);
    expect(rule.shouldUnlock(snapshot({ totalReps: 501 }))).toBe(true);
  });

  it('rejects a non-positive threshold at construction', () => {
    expect(() => new TotalRepsBadgeRule(0, metadata)).toThrow();
    expect(() => new TotalRepsBadgeRule(-5, metadata)).toThrow();
  });
});

describe('WorkoutsLoggedBadgeRule', () => {
  const metadata = { badgeId: 'w-10', name: 'n', description: 'd' };

  it('unlocks when totalWorkouts reaches the threshold', () => {
    const rule = new WorkoutsLoggedBadgeRule(10, metadata);
    expect(rule.shouldUnlock(snapshot({ totalWorkouts: 9 }))).toBe(false);
    expect(rule.shouldUnlock(snapshot({ totalWorkouts: 10 }))).toBe(true);
    expect(rule.shouldUnlock(snapshot({ totalWorkouts: 11 }))).toBe(true);
  });
});

describe('DaysInARowBadgeRule', () => {
  const metadata = { badgeId: 'd-7', name: 'n', description: 'd' };

  it('finds a run of exactly N consecutive days', () => {
    const rule = new DaysInARowBadgeRule(7, metadata);
    const days = sequentialDays('2026-11-01', 7);
    expect(rule.shouldUnlock(snapshot({ activeDays: days }))).toBe(true);
  });

  it('does not unlock when the window has gaps', () => {
    const rule = new DaysInARowBadgeRule(7, metadata);
    const days = [
      '2026-11-01',
      '2026-11-02',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ];
    expect(rule.shouldUnlock(snapshot({ activeDays: days }))).toBe(false);
  });

  it('rejects a threshold above the 60-day history window', () => {
    expect(() => new DaysInARowBadgeRule(61, metadata)).toThrow(/60-day history window/);
  });
});

describe('StageCompletedBadgeRule', () => {
  const metadata = {
    badgeId: 'stage-kindergarten',
    name: 'Kindergarten graduate',
    description: 'Finished kindergarten.',
  };

  it('unlocks when the compound id is in the snapshot', () => {
    const rule = new StageCompletedBadgeRule('school', 'kindergarten', metadata);
    expect(rule.shouldUnlock(snapshot({ completedStages: ['school:kindergarten'] }))).toBe(true);
  });

  it('does not unlock for a different line or stage', () => {
    const rule = new StageCompletedBadgeRule('school', 'kindergarten', metadata);
    expect(rule.shouldUnlock(snapshot({ completedStages: ['other:kindergarten'] }))).toBe(false);
    expect(rule.shouldUnlock(snapshot({ completedStages: ['school:bachelor'] }))).toBe(false);
    expect(rule.shouldUnlock(snapshot({ completedStages: [] }))).toBe(false);
  });

  it('rejects an empty questLineId or stageId at construction', () => {
    expect(() => new StageCompletedBadgeRule('', 'kindergarten', metadata)).toThrow();
    expect(() => new StageCompletedBadgeRule('school', '', metadata)).toThrow();
  });
});

describe('LevelReachedBadgeRule', () => {
  const metadata = { badgeId: 'l-5', name: 'n', description: 'd' };

  it('unlocks when highestLevel reaches the threshold', () => {
    const rule = new LevelReachedBadgeRule(5, metadata);
    expect(rule.shouldUnlock(snapshot({ highestLevel: 4 }))).toBe(false);
    expect(rule.shouldUnlock(snapshot({ highestLevel: 5 }))).toBe(true);
    expect(rule.shouldUnlock(snapshot({ highestLevel: 10 }))).toBe(true);
  });
});

describe('DefaultBadgeRegistryFactory', () => {
  it('registers every catalogue entry', () => {
    const registry = DefaultBadgeRegistryFactory.create();
    expect(registry.list().length).toBe(BADGE_CATALOGUE.length);
  });

  it('rejects a catalogue with duplicate badge ids', () => {
    const duplicated = [
      ...BADGE_CATALOGUE,
      {
        kind: 'workouts' as const,
        threshold: 1,
        rule: new WorkoutsLoggedBadgeRule(1, {
          badgeId: 'first-workout',
          name: 'duplicate',
          description: 'duplicate',
        }),
      },
    ];
    expect(() => DefaultBadgeRegistryFactory.validate(duplicated)).toThrow(/duplicate badgeId/);
  });

  it('preserves the four historic badge ids verbatim', () => {
    const ids = BADGE_CATALOGUE.map((e) => e.rule.metadata.badgeId);
    for (const required of ['first-workout', 'total-reps-100', 'seven-day-streak', 'level-5']) {
      expect(ids).toContain(required);
    }
  });

  it('preserves the four historic names and descriptions verbatim', () => {
    const byId = new Map(BADGE_CATALOGUE.map((e) => [e.rule.metadata.badgeId, e.rule.metadata]));
    expect(byId.get('first-workout')).toEqual({
      badgeId: 'first-workout',
      name: 'First rep down',
      description: 'Logged your first workout.',
    });
    expect(byId.get('total-reps-100')).toEqual({
      badgeId: 'total-reps-100',
      name: 'Century club',
      description: 'Logged 100 total reps across any exercise.',
    });
    expect(byId.get('seven-day-streak')).toEqual({
      badgeId: 'seven-day-streak',
      name: 'Seven in a row',
      description: 'Trained on seven consecutive days.',
    });
    expect(byId.get('level-5')).toEqual({
      badgeId: 'level-5',
      name: 'High five',
      description: 'Reached level 5.',
    });
  });
});

function sequentialDays(start: string, count: number): string[] {
  const out: string[] = [];
  const base = Date.parse(`${start}T00:00:00Z`);
  for (let i = 0; i < count; i += 1) {
    const d = new Date(base + i * 86_400_000);
    out.push(
      `${d.getUTCFullYear()}-${(d.getUTCMonth() + 1).toString().padStart(2, '0')}-${d
        .getUTCDate()
        .toString()
        .padStart(2, '0')}`
    );
  }
  return out;
}
