import type { BadgeRule } from './BadgeRule.js';
import { DaysInARowBadgeRule } from './DaysInARowBadgeRule.js';
import { LevelReachedBadgeRule } from './LevelReachedBadgeRule.js';
import { StageCompletedBadgeRule } from './StageCompletedBadgeRule.js';
import { TotalRepsBadgeRule } from './TotalRepsBadgeRule.js';
import { WorkoutsLoggedBadgeRule } from './WorkoutsLoggedBadgeRule.js';

/**
 * Metadata that is emitted alongside each rule in the public
 * `GET /achievements/catalogue` response so clients can render the
 * "next to earn" tile per type without hard-coding anything.
 */
export type BadgeKind = 'workouts' | 'totalReps' | 'daysInARow' | 'level' | 'stage';

export interface BadgeCatalogueEntry {
  readonly rule: BadgeRule;
  readonly kind: BadgeKind;
  readonly threshold: number;
}

/**
 * The entire badge catalogue. Each line is one badge; adding a new
 * one of an existing kind is a new row here and nothing else. A new
 * type of badge is a new `BadgeRule` class and a new allowed kind.
 *
 * The four existing badges (`first-workout`, `total-reps-100`,
 * `seven-day-streak`, `level-5`) MUST keep their exact ids, names
 * and descriptions so nobody loses a badge or earns one twice after
 * this migration lands.
 */
export const BADGE_CATALOGUE: readonly BadgeCatalogueEntry[] = [
  entry(
    'workouts',
    1,
    new WorkoutsLoggedBadgeRule(1, {
      badgeId: 'first-workout',
      name: 'First rep down',
      description: 'Logged your first workout.',
    })
  ),
  entry(
    'workouts',
    10,
    new WorkoutsLoggedBadgeRule(10, {
      badgeId: 'workouts-10',
      name: 'Double digits',
      description: 'Logged ten workouts.',
    })
  ),
  entry(
    'workouts',
    50,
    new WorkoutsLoggedBadgeRule(50, {
      badgeId: 'workouts-50',
      name: 'Regular',
      description: 'Logged fifty workouts.',
    })
  ),
  entry(
    'workouts',
    100,
    new WorkoutsLoggedBadgeRule(100, {
      badgeId: 'workouts-100',
      name: 'Part of the furniture',
      description: 'Logged a hundred workouts.',
    })
  ),
  entry(
    'totalReps',
    100,
    new TotalRepsBadgeRule(100, {
      badgeId: 'total-reps-100',
      name: 'Century club',
      description: 'Logged 100 total reps across any exercise.',
    })
  ),
  entry(
    'totalReps',
    500,
    new TotalRepsBadgeRule(500, {
      badgeId: 'total-reps-500',
      name: 'Warmed up',
      description: 'Logged 500 total reps.',
    })
  ),
  entry(
    'totalReps',
    1_000,
    new TotalRepsBadgeRule(1_000, {
      badgeId: 'total-reps-1000',
      name: 'Four figures',
      description: 'Logged 1,000 total reps.',
    })
  ),
  entry(
    'totalReps',
    5_000,
    new TotalRepsBadgeRule(5_000, {
      badgeId: 'total-reps-5000',
      name: 'Rep machine',
      description: 'Logged 5,000 total reps.',
    })
  ),
  entry(
    'totalReps',
    10_000,
    new TotalRepsBadgeRule(10_000, {
      badgeId: 'total-reps-10000',
      name: 'Ten thousand club',
      description: 'Logged 10,000 total reps.',
    })
  ),
  entry(
    'daysInARow',
    7,
    new DaysInARowBadgeRule(7, {
      badgeId: 'seven-day-streak',
      name: 'Seven in a row',
      description: 'Trained on seven consecutive days.',
    })
  ),
  entry(
    'daysInARow',
    14,
    new DaysInARowBadgeRule(14, {
      badgeId: 'days-in-a-row-14',
      name: 'Two weeks strong',
      description: 'Trained on fourteen consecutive days.',
    })
  ),
  entry(
    'daysInARow',
    30,
    new DaysInARowBadgeRule(30, {
      badgeId: 'days-in-a-row-30',
      name: 'Thirty straight',
      description: 'Trained on thirty consecutive days.',
    })
  ),
  entry(
    'daysInARow',
    60,
    new DaysInARowBadgeRule(60, {
      badgeId: 'days-in-a-row-60',
      name: 'No days off',
      description: 'Trained on sixty consecutive days.',
    })
  ),
  entry(
    'level',
    5,
    new LevelReachedBadgeRule(5, {
      badgeId: 'level-5',
      name: 'High five',
      description: 'Reached level 5.',
    })
  ),
  entry(
    'level',
    10,
    new LevelReachedBadgeRule(10, {
      badgeId: 'level-10',
      name: 'Perfect ten',
      description: 'Reached level 10.',
    })
  ),
  entry(
    'level',
    20,
    new LevelReachedBadgeRule(20, {
      badgeId: 'level-20',
      name: 'Top shelf',
      description: 'Reached level 20.',
    })
  ),
  entry(
    'stage',
    1,
    new StageCompletedBadgeRule('school', 'kindergarten', {
      badgeId: 'stage-kindergarten',
      name: 'Kindergarten graduate',
      description: 'Finished kindergarten in the school quest line.',
    })
  ),
  entry(
    'stage',
    2,
    new StageCompletedBadgeRule('school', 'primary', {
      badgeId: 'stage-primary',
      name: 'Primary school graduate',
      description: 'Finished primary school in the school quest line.',
    })
  ),
  entry(
    'stage',
    3,
    new StageCompletedBadgeRule('school', 'high-school', {
      badgeId: 'stage-high-school',
      name: 'High school graduate',
      description: 'Finished high school in the school quest line.',
    })
  ),
  entry(
    'stage',
    4,
    new StageCompletedBadgeRule('school', 'bachelor', {
      badgeId: 'stage-bachelor',
      name: 'Cap and gown',
      description: "Graduated the bachelor's degree in the school quest line.",
    })
  ),
];

function entry(kind: BadgeKind, threshold: number, rule: BadgeRule): BadgeCatalogueEntry {
  return { kind, threshold, rule };
}
