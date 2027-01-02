/**
 * Shared event and API contracts for Gym services.
 *
 * Event schemas live under `./events/`; HTTP API schemas live under `./api/`.
 * Both folders are populated as each service is built.
 *
 * Any change to an existing schema is a breaking change and requires explicit
 * owner approval before merging. See `docs/events.md` for the versioning rule.
 */

export * as CatalogueApi from './api/catalogue.js';
export * as AuthApi from './api/auth.js';
export * as LoggingApi from './api/logging.js';
export * as MediaApi from './api/media.js';
export * as ProgressApi from './api/progress.js';
export * as AchievementsApi from './api/achievements.js';
export * as RemindersApi from './api/reminders.js';
export * as QuestsApi from './api/quests.js';
export * as UserRegisteredV1Event from './events/userRegistered.v1.js';
export * as WorkoutLoggedV1Event from './events/workoutLogged.v1.js';
export * as ProgressLevelUpV1Event from './events/progressLevelUp.v1.js';
export * as StreakBrokenV1Event from './events/streakBroken.v1.js';
export * as StreakFrozenV1Event from './events/streakFrozen.v1.js';
export * as AchievementUnlockedV1Event from './events/achievementUnlocked.v1.js';
export * as QuestDayCompletedV1Event from './events/questDayCompleted.v1.js';
export * as QuestWeekCompletedV1Event from './events/questWeekCompleted.v1.js';
export * as QuestStageCompletedV1Event from './events/questStageCompleted.v1.js';
