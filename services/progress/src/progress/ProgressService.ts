import type { ExerciseRegistry, WorkoutEventLike } from '@gym/exercise-core';
import type {
  ProgressApi,
  QuestDayCompletedV1Event,
  QuestWeekCompletedV1Event,
  WorkoutLoggedV1Event,
} from '@gym/contracts';
import {
  PROGRESS_LEVEL_UP_V1_DETAIL_TYPE,
  type ProgressLevelUpV1,
} from '@gym/contracts/events/progressLevelUp.v1';
import {
  STREAK_BROKEN_V1_DETAIL_TYPE,
  type StreakBrokenV1,
} from '@gym/contracts/events/streakBroken.v1';
import {
  STREAK_FROZEN_V1_DETAIL_TYPE,
  type StreakFrozenV1,
} from '@gym/contracts/events/streakFrozen.v1';

/**
 * Hard cap on the bonus gains the quests service may add through
 * one `quest.day_completed.v1` event. A misbehaving quest service
 * cannot inflate XP past this ceiling; the normal daily bonuses
 * live well under it.
 */
const QUEST_DAY_BONUS_CAP = 500;
/**
 * Hard cap on the freeze grant the quests service may request in
 * one `quest.week_completed.v1` event. The service enforces its
 * own freeze-balance cap on top of this.
 */
const QUEST_WEEK_FREEZE_CAP = 2;
/**
 * Event-bus source the progress service is willing to accept quest
 * events from. The caller passes this through from the EventBridge
 * envelope so a malicious publisher cannot forge a bonus.
 */
const QUEST_EVENT_SOURCE = 'gym.quests';

import type { EventPublisher } from '../events/EventPublisher.js';
import type { Clock } from '../util/Clock.js';
import type { IdGenerator } from '../util/IdGenerator.js';
import { LocalDate } from '../util/LocalDate.js';
import { FreezeRules } from './FreezeRules.js';
import type {
  DeferredEventRecord,
  ProgressRepository,
  ProgressWriteOutcome,
} from './ProgressRepository.js';
import { ProgressServiceError } from './ProgressServiceErrors.js';
import type { DailySummaryRecord, ProgressStateRecord } from './ProgressStateRecord.js';
import { StreakRules } from './StreakRules.js';
import { XpRules } from './XpRules.js';

const DEFAULT_TIME_ZONE = 'UTC';
const DEFAULT_TARGET_EXERCISE_ID = 'pushup';
const PROCESSED_EVENT_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_WRITE_ATTEMPTS = 5;

export interface ProgressServiceDeps {
  readonly progress: ProgressRepository;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly exercises: ExerciseRegistry;
}

/**
 * Core service for the progress bounded context.
 *
 * Every write that touches state goes through the repository's
 * `TransactWrite` path, guarded by a per-row version. A duplicate
 * event dedupes against the processed-event claim inside the same
 * transaction. The downstream events the service wants to publish
 * are serialised into the processed-event record with deterministic
 * ids worked out from the input eventId, so a retry after a failed
 * publish re-publishes the same payloads with the same ids and
 * never double-pays XP.
 *
 * Per-exercise scoring is delegated to strategies in the injected
 * {@link ExerciseRegistry}; this class never branches on the event's
 * `kind` field.
 */
export class ProgressService {
  public constructor(private readonly deps: ProgressServiceDeps) {}

  /**
   * Return the user's state as a {@link ProgressApi.ProgressState},
   * seeding a fresh row for a new user.
   */
  public async getProgress(userId: string): Promise<ProgressApi.ProgressState> {
    const stored = await this.ensureState(userId);
    return this.toApi(stored);
  }

  /**
   * Return the user's today-slice. Used by the public
   * `GET /progress/today` and the internal IAM-auth route.
   */
  public async getToday(userId: string): Promise<ProgressApi.ProgressToday> {
    const stored = await this.ensureState(userId);
    const todayLocalDate = LocalDate.fromIsoUtc(this.deps.clock.nowIso(), stored.timeZone);
    const summary = await this.deps.progress.getDailySummary(stored.userId, todayLocalDate);
    const repsToday = summary?.targetReps ?? 0;
    const countedToday = summary !== null ? summary.targetHit || summary.activityCount > 0 : false;
    const effectiveStreakDays = StreakRules.effectiveStreak({
      todayLocalDate,
      lastActiveLocalDate: stored.lastActiveLocalDate,
      streakDays: stored.streakDays,
      freezeBalance: stored.freezeBalance,
    });
    const activeTarget = ProgressService.activeTargetFor(stored.dailyTarget, todayLocalDate);
    const repsPerDay = activeTarget !== null ? activeTarget.repsPerDay : null;
    const remainingToday =
      activeTarget !== null ? Math.max(0, activeTarget.repsPerDay - repsToday) : null;
    return {
      userId: stored.userId,
      timeZone: stored.timeZone,
      localDate: todayLocalDate,
      repsToday,
      repsPerDay,
      remainingToday,
      countedToday,
      effectiveStreakDays,
      freezeBalance: stored.freezeBalance,
      lastActiveLocalDate: stored.lastActiveLocalDate,
    };
  }

  private static activeTargetFor(
    target: ProgressStateRecord['dailyTarget'],
    todayLocalDate: string
  ): ProgressStateRecord['dailyTarget'] {
    if (target === null) {
      return null;
    }
    const startMs = Date.parse(`${target.startLocalDate}T00:00:00Z`);
    const todayMs = Date.parse(`${todayLocalDate}T00:00:00Z`);
    if (Number.isNaN(startMs) || Number.isNaN(todayMs)) {
      return null;
    }
    if (todayMs < startMs) {
      return null;
    }
    const dayMs = 24 * 60 * 60 * 1000;
    const dayIndex = Math.floor((todayMs - startMs) / dayMs);
    if (dayIndex >= target.durationDays) {
      return null;
    }
    return target;
  }

  /**
   * Update the user's time zone. Retries on an optimistic-version
   * conflict so a concurrent workout cannot clobber the change.
   */
  public async setTimeZone(userId: string, timeZone: string): Promise<ProgressApi.ProgressState> {
    if (!LocalDate.isValidZone(timeZone)) {
      throw new ProgressServiceError('INVALID_TIME_ZONE', `invalid IANA time zone: ${timeZone}`);
    }
    return this.applyStateChange(userId, (current) => ({ ...current, timeZone }));
  }

  /**
   * Set (or replace) the user's daily reps target.
   */
  public async setDailyTarget(
    userId: string,
    request: ProgressApi.SetDailyTargetRequest
  ): Promise<ProgressApi.ProgressState> {
    return this.applyStateChange(userId, (current) => {
      const startLocalDate = LocalDate.fromIsoUtc(this.deps.clock.nowIso(), current.timeZone);
      const totalReps = request.repsPerDay * request.durationDays;
      return {
        ...current,
        dailyTarget: {
          exerciseId: DEFAULT_TARGET_EXERCISE_ID,
          repsPerDay: request.repsPerDay,
          durationDays: request.durationDays,
          startLocalDate,
          totalReps,
          remainingReps: totalReps,
          completedDays: 0,
        },
      };
    });
  }

  /**
   * Grant freezes, capped by {@link FreezeRules.MAX_FREEZES}. Safe
   * against a concurrent workout; retries on conflict.
   */
  public async grantFreezes(userId: string, amount: number): Promise<ProgressApi.ProgressState> {
    return this.applyStateChange(userId, (current) => ({
      ...current,
      freezeBalance: FreezeRules.grant(current.freezeBalance, amount),
    }));
  }

  /**
   * Consume one `workout.logged.v1` event.
   *
   * The whole fold runs inside a bounded retry loop: on a version
   * conflict the service re-reads state and day, re-runs the rules
   * and re-submits the transaction. Downstream events are prepared
   * before the transaction and published after a successful commit;
   * a publish failure throws so the Lambda retries with the same
   * input and the stored processed-event record replays the same
   * payloads with the same ids.
   */
  public async handleWorkoutLogged(event: WorkoutLoggedV1Event.WorkoutLoggedV1): Promise<void> {
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const stored = await this.ensureState(event.userId);
      const exercise = this.deps.exercises.get(event.kind);
      const localDate = LocalDate.fromIsoUtc(event.loggedAt, stored.timeZone);
      const storedSummary = await this.deps.progress.getDailySummary(event.userId, localDate);
      const existingSummary: DailySummaryRecord = storedSummary ?? {
        userId: event.userId,
        localDate,
        targetReps: 0,
        activityCount: 0,
        targetHit: false,
        version: 0,
      };
      const expectedSummaryVersion = storedSummary === null ? null : storedSummary.version;
      const folded = this.foldAgainst(
        stored,
        event,
        exercise,
        existingSummary,
        expectedSummaryVersion
      );
      const outcome = await this.deps.progress.applyWorkout({
        state: folded.nextState,
        expectedStateVersion: stored.version,
        summary: folded.nextSummary,
        expectedSummaryVersion: folded.expectedSummaryVersion,
        deferredEvents: folded.deferredEvents,
        eventId: event.eventId,
        processedTtlSeconds: PROCESSED_EVENT_TTL_SECONDS,
      });
      if (outcome.kind === 'applied') {
        await this.publishDeferred(folded.deferredEvents);
        return;
      }
      if (outcome.kind === 'alreadyProcessed') {
        await this.publishDeferred(outcome.deferredEvents);
        return;
      }
      // conflict: fall through to retry with a fresh read.
    }
    throw new ProgressServiceError(
      'CONFLICT',
      `handleWorkoutLogged: too many optimistic-concurrency conflicts for event ${event.eventId}`
    );
  }

  /**
   * Consume one `quest.day_completed.v1` event.
   *
   * Adds the quest's daily bonus to XP, marks the local date active
   * (so a push-up-only day still extends the streak when the user
   * has no separate daily target), and leaves the summary's
   * `targetReps` alone. The write goes through the same transactional
   * path as a workout so a parallel `workout.logged.v1` can neither
   * lose the bonus nor advance the streak twice in one day.
   *
   * `source` is the EventBridge envelope source. The service refuses
   * anything other than `gym.quests` so a forged event on the bus
   * cannot inflate XP.
   */
  public async handleQuestDayCompleted(
    event: QuestDayCompletedV1Event.QuestDayCompletedV1,
    source: string
  ): Promise<void> {
    if (source !== QUEST_EVENT_SOURCE) {
      throw new ProgressServiceError(
        'BAD_REQUEST',
        `handleQuestDayCompleted: refusing event from untrusted source ${source}`
      );
    }
    const bonus = Math.min(Math.max(0, Math.floor(event.bonusGains)), QUEST_DAY_BONUS_CAP);
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const stored = await this.ensureState(event.userId);
      const storedSummary = await this.deps.progress.getDailySummary(event.userId, event.localDate);
      const existingSummary: DailySummaryRecord = storedSummary ?? {
        userId: event.userId,
        localDate: event.localDate,
        targetReps: 0,
        activityCount: 0,
        targetHit: false,
        version: 0,
      };
      const expectedSummaryVersion = storedSummary === null ? null : storedSummary.version;
      const wasCounted = existingSummary.targetHit || existingSummary.activityCount > 0;
      const nextSummary: DailySummaryRecord = {
        ...existingSummary,
        activityCount: existingSummary.activityCount + (wasCounted ? 0 : 1),
        version: existingSummary.version + 1,
      };
      const nowCounted = nextSummary.targetHit || nextSummary.activityCount > 0;
      let nextState: ProgressStateRecord = stored;
      const deferred: DeferredEventRecord[] = [];
      if (nowCounted && !wasCounted) {
        const outcome = StreakRules.onActiveDay({
          todayLocalDate: event.localDate,
          lastActiveLocalDate: stored.lastActiveLocalDate,
          streakDays: stored.streakDays,
          freezeBalance: stored.freezeBalance,
        });
        // An event for an older local date must never move the
        // streak backwards. `onActiveDay` returns `kind: 'held'`
        // for a today <= lastActiveLocalDate, which we still want
        // to leave the state untouched.
        if (outcome.kind !== 'held') {
          nextState = {
            ...nextState,
            streakDays: outcome.streakDays,
            freezeBalance: outcome.freezeBalance,
            lastActiveLocalDate: event.localDate,
          };
          const streakEvent = this.buildStreakEvent(event.eventId, event.userId, outcome);
          if (streakEvent !== null) {
            deferred.push(streakEvent);
          }
        }
      }
      if (bonus > 0) {
        const previousLevel = XpRules.levelForXp(nextState.xp);
        const newXp = nextState.xp + bonus;
        const newLevel = XpRules.levelForXp(newXp);
        nextState = { ...nextState, xp: newXp, level: newLevel };
        if (newLevel > previousLevel) {
          deferred.push(
            this.buildLevelUpEvent(event.eventId, event.userId, previousLevel, newLevel, newXp)
          );
        }
      }
      nextState = { ...nextState, version: stored.version + 1 };
      const outcome = await this.deps.progress.applyWorkout({
        state: nextState,
        expectedStateVersion: stored.version,
        summary: nextSummary,
        expectedSummaryVersion,
        deferredEvents: deferred,
        eventId: event.eventId,
        processedTtlSeconds: PROCESSED_EVENT_TTL_SECONDS,
      });
      if (outcome.kind === 'applied') {
        await this.publishDeferred(deferred);
        return;
      }
      if (outcome.kind === 'alreadyProcessed') {
        await this.publishDeferred(outcome.deferredEvents);
        return;
      }
    }
    throw new ProgressServiceError(
      'CONFLICT',
      `handleQuestDayCompleted: too many conflicts for event ${event.eventId}`
    );
  }

  /**
   * Consume one `quest.week_completed.v1` event. Grants the
   * requested freezes, capped first by the hard event cap and then
   * by {@link FreezeRules.grant}. Dedupes on event id.
   */
  public async handleQuestWeekCompleted(
    event: QuestWeekCompletedV1Event.QuestWeekCompletedV1,
    source: string
  ): Promise<void> {
    if (source !== QUEST_EVENT_SOURCE) {
      throw new ProgressServiceError(
        'BAD_REQUEST',
        `handleQuestWeekCompleted: refusing event from untrusted source ${source}`
      );
    }
    const requested = Math.min(
      Math.max(0, Math.floor(event.freezesGranted)),
      QUEST_WEEK_FREEZE_CAP
    );
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const stored = await this.ensureState(event.userId);
      // Use the day row keyed on the week start as the dedupe gate:
      // writing it under attribute_not_exists ensures a second event
      // for the same week collapses to alreadyProcessed. The summary
      // columns are left at zero so the row is purely a marker.
      const markerDate = `quest-week-${event.weekStartLocalDate}`;
      const storedMarker = await this.deps.progress.getDailySummary(event.userId, markerDate);
      const expectedMarkerVersion = storedMarker === null ? null : storedMarker.version;
      const nextMarker: DailySummaryRecord = {
        userId: event.userId,
        localDate: markerDate,
        targetReps: 0,
        activityCount: storedMarker === null ? 1 : storedMarker.activityCount,
        targetHit: false,
        version: (storedMarker?.version ?? 0) + 1,
      };
      const nextState: ProgressStateRecord = {
        ...stored,
        freezeBalance: FreezeRules.grant(stored.freezeBalance, requested),
        version: stored.version + 1,
      };
      const outcome = await this.deps.progress.applyWorkout({
        state: nextState,
        expectedStateVersion: stored.version,
        summary: nextMarker,
        expectedSummaryVersion: expectedMarkerVersion,
        deferredEvents: [],
        eventId: event.eventId,
        processedTtlSeconds: PROCESSED_EVENT_TTL_SECONDS,
      });
      if (outcome.kind === 'applied' || outcome.kind === 'alreadyProcessed') {
        return;
      }
    }
    throw new ProgressServiceError(
      'CONFLICT',
      `handleQuestWeekCompleted: too many conflicts for event ${event.eventId}`
    );
  }

  /**
   * One attempt at the state-only path. Reads, mutates and writes
   * with a version guard, retrying on conflict.
   */
  private async applyStateChange(
    userId: string,
    mutate: (current: ProgressStateRecord) => ProgressStateRecord
  ): Promise<ProgressApi.ProgressState> {
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const current = await this.ensureState(userId);
      const next: ProgressStateRecord = {
        ...mutate(current),
        version: current.version + 1,
      };
      const outcome = await this.deps.progress.putState(current, next);
      if (outcome.kind === 'applied') {
        return this.toApi(next);
      }
    }
    throw new ProgressServiceError(
      'CONFLICT',
      `applyStateChange: too many optimistic-concurrency conflicts for user ${userId}`
    );
  }

  private foldAgainst(
    stored: ProgressStateRecord,
    event: WorkoutLoggedV1Event.WorkoutLoggedV1,
    exercise: ReturnType<ExerciseRegistry['get']>,
    existingSummary: DailySummaryRecord,
    expectedSummaryVersion: number | null
  ): {
    readonly nextState: ProgressStateRecord;
    readonly nextSummary: DailySummaryRecord;
    readonly expectedSummaryVersion: number | null;
    readonly deferredEvents: readonly DeferredEventRecord[];
  } {
    const target = stored.dailyTarget;
    const contributesToTarget = target !== null && target.exerciseId === event.kind;
    const effort = ProgressService.toWorkoutEvent(event);
    const repsForTarget = contributesToTarget
      ? exercise.summaryContribution.repsTowardTarget(effort)
      : 0;
    const marksActive = exercise.summaryContribution.marksDayActive(effort);
    const nextTargetReps = existingSummary.targetReps + repsForTarget;
    const nextActivityCount = existingSummary.activityCount + (marksActive ? 1 : 0);
    const wasTargetHit = existingSummary.targetHit;
    const nowTargetHit =
      wasTargetHit ||
      (target !== null && contributesToTarget && nextTargetReps >= target.repsPerDay);
    const nextSummary: DailySummaryRecord = {
      userId: existingSummary.userId,
      localDate: existingSummary.localDate,
      targetReps: nextTargetReps,
      activityCount: nextActivityCount,
      targetHit: nowTargetHit,
      version: existingSummary.version + 1,
    };
    const wasCounted = existingSummary.targetHit || existingSummary.activityCount > 0;
    const nowCounted = nowTargetHit || nextActivityCount > 0;

    let nextState: ProgressStateRecord = stored;
    const deferred: DeferredEventRecord[] = [];

    if (nowCounted && !wasCounted) {
      const outcome = StreakRules.onActiveDay({
        todayLocalDate: existingSummary.localDate,
        lastActiveLocalDate: stored.lastActiveLocalDate,
        streakDays: stored.streakDays,
        freezeBalance: stored.freezeBalance,
      });
      nextState = {
        ...nextState,
        streakDays: outcome.streakDays,
        freezeBalance: outcome.freezeBalance,
        lastActiveLocalDate: existingSummary.localDate,
      };
      const streakEvent = this.buildStreakEvent(event.eventId, event.userId, outcome);
      if (streakEvent !== null) {
        deferred.push(streakEvent);
      }
    }

    const dailyTargetHitThisEvent = nowTargetHit && !wasTargetHit;
    const bonusXp = dailyTargetHitThisEvent ? XpRules.DAILY_TARGET_BONUS_XP : 0;
    const baseXp = exercise.xpRule.baseXp(effort);
    const earnedXp = baseXp + bonusXp;
    if (earnedXp > 0) {
      const previousLevel = XpRules.levelForXp(nextState.xp);
      const newXp = nextState.xp + earnedXp;
      const newLevel = XpRules.levelForXp(newXp);
      nextState = { ...nextState, xp: newXp, level: newLevel };
      if (newLevel > previousLevel) {
        deferred.push(
          this.buildLevelUpEvent(event.eventId, event.userId, previousLevel, newLevel, newXp)
        );
      }
    }

    nextState = {
      ...nextState,
      dailyTarget: this.applyDailyTarget(
        nextState.dailyTarget,
        event,
        contributesToTarget,
        dailyTargetHitThisEvent
      ),
      version: stored.version + 1,
    };

    return {
      nextState,
      nextSummary,
      expectedSummaryVersion,
      deferredEvents: deferred,
    };
  }

  private async ensureState(userId: string): Promise<ProgressStateRecord> {
    const existing = await this.deps.progress.getState(userId);
    if (existing !== null) {
      return existing;
    }
    const fresh: ProgressStateRecord = {
      userId,
      timeZone: DEFAULT_TIME_ZONE,
      xp: 0,
      level: 1,
      streakDays: 0,
      freezeBalance: 0,
      lastActiveLocalDate: null,
      dailyTarget: null,
      version: 0,
    };
    // Expected version `null` means "the row does not exist". A
    // concurrent seed collapses onto whichever write wins; the
    // loser reads the winner back on the next read.
    const outcome = await this.deps.progress.putState(
      { ...fresh, version: 0 },
      { ...fresh, version: 1 }
    );
    if (outcome.kind === 'applied') {
      return { ...fresh, version: 1 };
    }
    const reread = await this.deps.progress.getState(userId);
    if (reread !== null) {
      return reread;
    }
    return fresh;
  }

  private applyDailyTarget(
    target: ProgressStateRecord['dailyTarget'],
    event: WorkoutLoggedV1Event.WorkoutLoggedV1,
    contributesToTarget: boolean,
    completedToday: boolean
  ): ProgressStateRecord['dailyTarget'] {
    if (target === null) {
      return null;
    }
    const completedDays = completedToday ? target.completedDays + 1 : target.completedDays;
    if (!contributesToTarget) {
      return completedToday ? { ...target, completedDays } : target;
    }
    const remainingReps = Math.max(0, target.remainingReps - event.reps);
    return { ...target, remainingReps, completedDays };
  }

  private buildStreakEvent(
    sourceEventId: string,
    userId: string,
    outcome: ReturnType<typeof StreakRules.onActiveDay>
  ): DeferredEventRecord | null {
    const occurredAt = this.deps.clock.nowIso();
    if (outcome.kind === 'frozen') {
      const payload: StreakFrozenV1 = {
        eventId: `${sourceEventId}:streak-frozen`,
        userId,
        streakDaysAfter: outcome.streakDays,
        missedDays: outcome.missedDays,
        remainingFreezes: outcome.freezeBalance,
        occurredAt,
      };
      return {
        eventId: payload.eventId,
        detailType: STREAK_FROZEN_V1_DETAIL_TYPE,
        detail: payload as unknown as Record<string, unknown>,
      };
    }
    if (outcome.kind === 'broken') {
      const payload: StreakBrokenV1 = {
        eventId: `${sourceEventId}:streak-broken`,
        userId,
        previousStreakDays: outcome.previousStreakDays,
        missedDays: outcome.missedDays,
        occurredAt,
      };
      return {
        eventId: payload.eventId,
        detailType: STREAK_BROKEN_V1_DETAIL_TYPE,
        detail: payload as unknown as Record<string, unknown>,
      };
    }
    return null;
  }

  private buildLevelUpEvent(
    sourceEventId: string,
    userId: string,
    previousLevel: number,
    newLevel: number,
    xpTotal: number
  ): DeferredEventRecord {
    const payload: ProgressLevelUpV1 = {
      eventId: `${sourceEventId}:level-up`,
      userId,
      previousLevel,
      newLevel,
      xpTotal,
      occurredAt: this.deps.clock.nowIso(),
    };
    return {
      eventId: payload.eventId,
      detailType: PROGRESS_LEVEL_UP_V1_DETAIL_TYPE,
      detail: payload as unknown as Record<string, unknown>,
    };
  }

  private async publishDeferred(events: readonly DeferredEventRecord[]): Promise<void> {
    for (const payload of events) {
      await this.deps.events.publish(payload.detailType, payload.detail);
    }
  }

  private static toWorkoutEvent(event: WorkoutLoggedV1Event.WorkoutLoggedV1): WorkoutEventLike {
    return {
      reps: event.reps,
      ...(event.weightKg === undefined ? {} : { weightKg: event.weightKg }),
      ...(event.durationSeconds === undefined ? {} : { durationSeconds: event.durationSeconds }),
    };
  }

  private toApi(record: ProgressStateRecord): ProgressApi.ProgressState {
    const todayLocalDate = LocalDate.fromIsoUtc(this.deps.clock.nowIso(), record.timeZone);
    const effectiveStreakDays = StreakRules.effectiveStreak({
      todayLocalDate,
      lastActiveLocalDate: record.lastActiveLocalDate,
      streakDays: record.streakDays,
      freezeBalance: record.freezeBalance,
    });
    const xpToNextLevel = XpRules.xpToNextLevel(record.xp);
    return {
      userId: record.userId,
      timeZone: record.timeZone,
      xp: record.xp,
      level: record.level,
      xpToNextLevel,
      streakDays: record.streakDays,
      freezeBalance: record.freezeBalance,
      effectiveStreakDays,
      lastActiveLocalDate: record.lastActiveLocalDate,
      dailyTarget: record.dailyTarget,
    };
  }
}

export type { ProgressWriteOutcome };
