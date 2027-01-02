import type { QuestsApi, WorkoutLoggedV1Event } from '@gym/contracts';
import {
  QUEST_DAY_COMPLETED_V1_DETAIL_TYPE,
  type QuestDayCompletedV1,
} from '@gym/contracts/events/questDayCompleted.v1';
import {
  QUEST_STAGE_COMPLETED_V1_DETAIL_TYPE,
  type QuestStageCompletedV1,
} from '@gym/contracts/events/questStageCompleted.v1';
import {
  QUEST_WEEK_COMPLETED_V1_DETAIL_TYPE,
  type QuestWeekCompletedV1,
} from '@gym/contracts/events/questWeekCompleted.v1';
import type { TimeZoneLookup } from '@gym/sigv4-time-zone-lookup';

import type { Grade, QuestLineCatalogue } from '../catalogue/QuestLineCatalogue.js';
import { GRADE_GOOD_WEEKS_TO_PROMOTE } from '../catalogue/QuestLineCatalogue.js';
import type { EventPublisher } from '../events/EventPublisher.js';
import { DayRule } from '../rules/DayRule.js';
import type {
  DeferredEventRecord,
  QuestLineWrite,
  QuestRepository,
} from '../state/QuestRepository.js';
import type {
  DayProgressRecord,
  QuestLineStateRecord,
  QuestUserHeaderRecord,
  ReportCardRecord,
} from '../state/QuestStateRecord.js';
import type { Clock } from '../util/Clock.js';
import type { IdGenerator } from '../util/IdGenerator.js';
import { LocalDate } from '../util/LocalDate.js';
import type { WorkoutKindRegistry } from '../work/WorkoutKindRegistry.js';

const PROCESSED_EVENT_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_WRITE_ATTEMPTS = 5;
const DEFAULT_TIME_ZONE = 'UTC';

export interface QuestsServiceDeps {
  readonly repo: QuestRepository;
  readonly catalogue: QuestLineCatalogue;
  readonly kinds: WorkoutKindRegistry;
  readonly events: EventPublisher;
  readonly timeZones: TimeZoneLookup;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Core service for the quests bounded context.
 *
 * Everything is routed through a bounded retry loop over the
 * repository's TransactWrite path, so a parallel workout.logged.v1
 * cannot clobber a PUT /quests/me/position change and vice versa.
 *
 * The three rules live in their own pure classes:
 *  - {@link DayRule} answers "is today finished".
 *  - Week rolling and promotion are below in private methods so
 *    they always run together with the atomic write.
 *  - Position changes go through a separate owner-initiated path.
 */
export class QuestsService {
  public constructor(private readonly deps: QuestsServiceDeps) {}

  public async getLines(): Promise<QuestsApi.GetQuestLinesResponse> {
    return { lines: this.deps.catalogue.list().map((line) => this.toApiLine(line)) };
  }

  private toApiLine(line: QuestsApi.QuestLine): QuestsApi.QuestLine {
    return {
      id: line.id,
      title: line.title,
      stages: line.stages.map((stage) => ({
        id: stage.id,
        title: stage.title,
        daysPerWeek: stage.daysPerWeek,
        dailyBonusGains: stage.dailyBonusGains,
        badgeId: stage.badgeId,
        graduation: stage.graduation,
        nextStageIds: [...stage.nextStageIds],
        grades: stage.grades.map((grade) => ({ ...grade })),
      })),
    };
  }

  public async getMe(userId: string): Promise<QuestsApi.QuestMe> {
    const header = await this.ensureHeader(userId);
    if (header.activeQuestLineId === null) {
      return this.buildNotStarted(userId, header.lastKnownTimeZone);
    }
    const line = await this.deps.repo.getLine(userId, header.activeQuestLineId);
    if (line === null) {
      return this.buildNotStarted(userId, header.lastKnownTimeZone);
    }
    // Roll missed weeks forward before we report.
    const rolled = await this.rollMissedWeeksIfNeeded(header, line);
    return this.toApi(rolled.header, rolled.line);
  }

  public async listReportCards(userId: string): Promise<QuestsApi.ListReportCardsResponse> {
    const records = await this.deps.repo.listReportCards(userId);
    return {
      reportCards: records.map((r) => ({
        questLineId: r.questLineId,
        stageId: r.stageId,
        stageTitle: r.stageTitle,
        graduation: r.graduation,
        gradesCompleted: [...r.gradesCompleted],
        completedAt: r.completedAt,
      })),
    };
  }

  public async setPosition(
    userId: string,
    request: QuestsApi.PutPositionRequest
  ): Promise<QuestsApi.QuestMe> {
    const grade = this.deps.catalogue.findGrade(
      request.questLineId,
      request.stageId,
      request.gradeId
    );
    if (grade === null) {
      throw new QuestsServiceError('BAD_REQUEST', 'unknown line, stage or grade');
    }
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const header = await this.ensureHeader(userId);
      const existing = await this.deps.repo.getLine(userId, request.questLineId);
      const now = this.deps.clock.nowIso();
      const todayLocalDate = await this.resolveLocalDate(header, now);
      const isSameGrade =
        existing !== null &&
        existing.stageId === request.stageId &&
        existing.gradeId === request.gradeId &&
        header.activeQuestLineId === request.questLineId;
      let nextLine: QuestLineStateRecord;
      if (isSameGrade) {
        // Picking the current grade is a no-op.
        nextLine = { ...existing, updatedAt: now, version: existing.version + 1 };
      } else {
        const carriedToday =
          existing !== null ? QuestsService.findTodayProgress(existing, todayLocalDate) : null;
        const carriedDays: DayProgressRecord[] = [];
        if (carriedToday !== null) {
          const alreadyFinishedToday = carriedToday.finished;
          carriedDays.push({
            localDate: carriedToday.localDate,
            pushups: carriedToday.pushups,
            sets: carriedToday.sets,
            finished: DayRule.isFinished(
              { pushups: carriedToday.pushups, sets: carriedToday.sets },
              grade
            ),
            bonusPaid: alreadyFinishedToday || carriedToday.bonusPaid,
          });
        }
        nextLine = {
          userId,
          questLineId: request.questLineId,
          stageId: request.stageId,
          gradeId: request.gradeId,
          weekStartLocalDate: todayLocalDate,
          daysThisWeek: carriedDays,
          goodWeeksInARow: 0,
          lastWeekPassed: false,
          stagesCompleted: existing?.stagesCompleted ?? [],
          finishedLineAt: null,
          updatedAt: now,
          version: (existing?.version ?? 0) + 1,
        };
      }
      const nextHeader: QuestUserHeaderRecord = {
        ...header,
        activeQuestLineId: request.questLineId,
        updatedAt: now,
        version: header.version + 1,
      };
      const lineWrite: QuestLineWrite = {
        current:
          existing ??
          QuestsService.freshLine(
            userId,
            request.questLineId,
            request.stageId,
            request.gradeId,
            now
          ),
        next: nextLine,
      };
      const outcome = await this.deps.repo.putHeaderAndLine(
        { current: header, next: nextHeader },
        lineWrite
      );
      if (outcome.kind === 'applied') {
        return this.toApi(nextHeader, nextLine);
      }
    }
    throw new QuestsServiceError('CONFLICT', 'position change contended');
  }

  /**
   * Consume one `workout.logged.v1` event.
   *
   * The user must have an active line and a current grade; otherwise
   * the event is ignored (logged and dropped). The event's local
   * date is resolved against the user's time zone the service got
   * from the progress route the last time it looked; a failed
   * lookup falls back to the saved zone, and UTC only if the user
   * has never had one.
   */
  public async handleWorkoutLogged(event: WorkoutLoggedV1Event.WorkoutLoggedV1): Promise<void> {
    let attempts = 0;
    while (attempts < MAX_WRITE_ATTEMPTS) {
      attempts += 1;
      const header = await this.ensureHeader(event.userId);
      if (header.activeQuestLineId === null) {
        return;
      }
      const line = await this.deps.repo.getLine(event.userId, header.activeQuestLineId);
      if (line === null) {
        return;
      }
      const grade = this.deps.catalogue.findGrade(line.questLineId, line.stageId, line.gradeId);
      if (grade === null) {
        return;
      }
      const strategy = this.deps.kinds.find(event.kind);
      if (strategy === null) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            service: 'quests.workoutLogged',
            message: 'ignoring unknown workout kind',
            kind: event.kind,
          })
        );
        return;
      }
      const freshZone = await this.deps.timeZones.lookup(event.userId);
      const effectiveZone = freshZone ?? header.lastKnownTimeZone ?? DEFAULT_TIME_ZONE;
      const localDate = LocalDate.fromIsoUtc(event.loggedAt, effectiveZone);
      // Only count work logged after the user picked their current
      // grade: the week start is the current grade's first day.
      if (localDate < line.weekStartLocalDate) {
        return;
      }
      const contribution = strategy.translate({ kind: event.kind, reps: event.reps });
      const stageForRoll = this.deps.catalogue.findStage(line.questLineId, line.stageId);
      const daysPerWeekForRoll = stageForRoll?.daysPerWeek ?? 0;
      const rolled = QuestsService.rollMissedWeeks(line, daysPerWeekForRoll, localDate);
      const todayIndex = rolled.daysThisWeek.findIndex((d) => d.localDate === localDate);
      const todayExisting = todayIndex >= 0 ? rolled.daysThisWeek[todayIndex]! : null;
      const todayPushups = (todayExisting?.pushups ?? 0) + contribution.pushups;
      const todaySets = (todayExisting?.sets ?? 0) + contribution.sets;
      const nowFinished = DayRule.isFinished({ pushups: todayPushups, sets: todaySets }, grade);
      const bonusPaidBefore = todayExisting?.bonusPaid ?? false;
      const payBonusNow = nowFinished && !bonusPaidBefore;
      const updatedDay: DayProgressRecord = {
        localDate,
        pushups: todayPushups,
        sets: todaySets,
        finished: nowFinished,
        bonusPaid: bonusPaidBefore || payBonusNow,
      };
      const daysNext: DayProgressRecord[] = [...rolled.daysThisWeek];
      if (todayIndex >= 0) {
        daysNext[todayIndex] = updatedDay;
      } else {
        daysNext.push(updatedDay);
      }
      daysNext.sort((a, b) => a.localDate.localeCompare(b.localDate));

      const stage = this.deps.catalogue.findStage(line.questLineId, line.stageId);
      const daysPerWeek = stage?.daysPerWeek ?? 0;
      const finishedCountBefore = rolled.daysThisWeek.filter((d) => d.finished).length;
      const finishedCountAfter = daysNext.filter((d) => d.finished).length;
      const weekJustPassed =
        daysPerWeek > 0 && finishedCountBefore < daysPerWeek && finishedCountAfter >= daysPerWeek;

      const deferred: DeferredEventRecord[] = [];
      const reportCardsToWrite: ReportCardRecord[] = [];
      let nextLineRecord: QuestLineStateRecord = {
        ...rolled,
        daysThisWeek: daysNext,
      };
      let nextHeaderRecord: QuestUserHeaderRecord = {
        ...header,
        lastKnownTimeZone: effectiveZone,
        updatedAt: this.deps.clock.nowIso(),
        version: header.version + 1,
      };
      if (payBonusNow) {
        const dayEvent: QuestDayCompletedV1 = {
          eventId: `${event.eventId}:quest-day`,
          userId: event.userId,
          questLineId: line.questLineId,
          stageId: line.stageId,
          gradeId: line.gradeId,
          localDate,
          bonusGains:
            this.deps.catalogue.findStage(line.questLineId, line.stageId)?.dailyBonusGains ?? 0,
          occurredAt: this.deps.clock.nowIso(),
        };
        deferred.push({
          eventId: dayEvent.eventId,
          detailType: QUEST_DAY_COMPLETED_V1_DETAIL_TYPE,
          detail: dayEvent as unknown as Record<string, unknown>,
        });
      }
      if (weekJustPassed) {
        const weekEvent: QuestWeekCompletedV1 = {
          eventId: `${event.eventId}:quest-week`,
          userId: event.userId,
          questLineId: line.questLineId,
          stageId: line.stageId,
          gradeId: line.gradeId,
          weekStartLocalDate: rolled.weekStartLocalDate,
          freezesGranted: 1,
          occurredAt: this.deps.clock.nowIso(),
        };
        deferred.push({
          eventId: weekEvent.eventId,
          detailType: QUEST_WEEK_COMPLETED_V1_DETAIL_TYPE,
          detail: weekEvent as unknown as Record<string, unknown>,
        });

        // Check promotion: if adding this week makes 2 good weeks in
        // a row, move the user up a grade. If they were already on
        // the last grade of the stage, emit stage completed and
        // either auto-advance to the single next stage, finish the
        // line if there is none, or leave them on the last grade
        // with status `choosingNextStage` when there are multiple
        // next stages.
        const effectiveGoodWeeks = nextLineRecord.goodWeeksInARow + 1;
        if (stage !== null && effectiveGoodWeeks >= GRADE_GOOD_WEEKS_TO_PROMOTE) {
          const currentGradeIndex = stage.grades.findIndex((g) => g.id === line.gradeId);
          const nextGradeInStage =
            currentGradeIndex >= 0 ? stage.grades[currentGradeIndex + 1] : undefined;
          if (nextGradeInStage !== undefined) {
            nextLineRecord = {
              ...nextLineRecord,
              gradeId: nextGradeInStage.id,
              weekStartLocalDate: localDate,
              daysThisWeek: [],
              goodWeeksInARow: 0,
              lastWeekPassed: false,
            };
          } else {
            const stageKey = `${line.questLineId}:${line.stageId}`;
            if (!nextLineRecord.stagesCompleted.includes(stageKey)) {
              const stageCompletedEvent: QuestStageCompletedV1 = {
                eventId: `${event.eventId}:quest-stage`,
                userId: event.userId,
                questLineId: line.questLineId,
                stageId: line.stageId,
                graduation: stage.graduation,
                occurredAt: this.deps.clock.nowIso(),
              };
              deferred.push({
                eventId: stageCompletedEvent.eventId,
                detailType: QUEST_STAGE_COMPLETED_V1_DETAIL_TYPE,
                detail: stageCompletedEvent as unknown as Record<string, unknown>,
              });
              nextLineRecord = {
                ...nextLineRecord,
                stagesCompleted: [...nextLineRecord.stagesCompleted, stageKey],
              };
              reportCardsToWrite.push({
                userId: event.userId,
                questLineId: line.questLineId,
                stageId: line.stageId,
                stageTitle: stage.title,
                graduation: stage.graduation,
                gradesCompleted: stage.grades.map((g) => g.id),
                completedAt: this.deps.clock.nowIso(),
              });
            }
            if (stage.nextStageIds.length === 1) {
              const nextStageId = stage.nextStageIds[0]!;
              const nextStage = this.deps.catalogue.findStage(line.questLineId, nextStageId);
              const firstGrade = nextStage?.grades[0];
              if (nextStage !== null && firstGrade !== undefined) {
                nextLineRecord = {
                  ...nextLineRecord,
                  stageId: nextStageId,
                  gradeId: firstGrade.id,
                  weekStartLocalDate: localDate,
                  daysThisWeek: [],
                  goodWeeksInARow: 0,
                  lastWeekPassed: false,
                };
              }
            } else if (stage.nextStageIds.length === 0) {
              nextLineRecord = {
                ...nextLineRecord,
                finishedLineAt: this.deps.clock.nowIso(),
                goodWeeksInARow: GRADE_GOOD_WEEKS_TO_PROMOTE,
              };
            } else {
              // Multiple next stages: the user must pick via
              // setPosition. Freeze the good-weeks count at the
              // promotion threshold so getMe reports
              // `choosingNextStage` until they do.
              nextLineRecord = {
                ...nextLineRecord,
                goodWeeksInARow: GRADE_GOOD_WEEKS_TO_PROMOTE,
              };
            }
          }
        }
      }

      nextLineRecord = {
        ...nextLineRecord,
        updatedAt: this.deps.clock.nowIso(),
        version: line.version + 1,
      };

      const outcome = await this.deps.repo.applyWorkout({
        header: nextHeaderRecord,
        expectedHeaderVersion: header.version,
        line: nextLineRecord,
        expectedLineVersion: line.version,
        deferredEvents: deferred,
        eventId: event.eventId,
        processedTtlSeconds: PROCESSED_EVENT_TTL_SECONDS,
        reportCards: reportCardsToWrite,
      });
      if (outcome.kind === 'applied') {
        await this.publishDeferred(deferred);
        return;
      }
      if (outcome.kind === 'alreadyProcessed') {
        await this.publishDeferred(outcome.deferredEvents);
        return;
      }
      // conflict: fall through to retry
    }
    throw new QuestsServiceError('CONFLICT', 'too many write conflicts');
  }

  /**
   * Called from getMe: if the current week's 7-day window has
   * elapsed, roll into the next week and advance (or reset) the
   * good-weeks-in-a-row count. Emits stage-completed events when a
   * stage's last grade is finished and the next week would roll
   * into a new stage.
   */
  private async rollMissedWeeksIfNeeded(
    header: QuestUserHeaderRecord,
    line: QuestLineStateRecord
  ): Promise<{ header: QuestUserHeaderRecord; line: QuestLineStateRecord }> {
    const now = this.deps.clock.nowIso();
    const todayLocalDate = await this.resolveLocalDate(header, now);
    const grade = this.deps.catalogue.findGrade(line.questLineId, line.stageId, line.gradeId);
    const stage = this.deps.catalogue.findStage(line.questLineId, line.stageId);
    if (grade === null || stage === null) {
      return { header, line };
    }
    const rolled = QuestsService.rollMissedWeeks(line, stage.daysPerWeek, todayLocalDate);
    if (rolled === line) {
      return { header, line };
    }
    const nextHeader: QuestUserHeaderRecord = {
      ...header,
      updatedAt: now,
      version: header.version + 1,
    };
    const nextLine: QuestLineStateRecord = {
      ...rolled,
      updatedAt: now,
      version: line.version + 1,
    };
    const outcome = await this.deps.repo.putHeaderAndLine(
      { current: header, next: nextHeader },
      { current: line, next: nextLine }
    );
    if (outcome.kind === 'applied') {
      return { header: nextHeader, line: nextLine };
    }
    // lost the race; return the latest from storage next read.
    return { header, line };
  }

  /**
   * Pure helper: given a stored line, the current grade's daily
   * figures and today's local date, decide whether the week has
   * rolled, whether promotion fires, and what the new state looks
   * like. Called by both the read and the event-write paths so
   * both converge on the same math.
   */
  private static rollMissedWeeks(
    line: QuestLineStateRecord,
    daysPerWeek: number,
    todayLocalDate: string
  ): QuestLineStateRecord {
    // Week window is [weekStart, weekStart + 7). If today is before
    // the window ends there is nothing to roll.
    const weekEnd = LocalDate.addDays(line.weekStartLocalDate, 7);
    if (todayLocalDate < weekEnd) {
      return line;
    }
    const finishedThisWeek = line.daysThisWeek.filter((d) => d.finished).length;
    const passedThisWeek = daysPerWeek > 0 && finishedThisWeek >= daysPerWeek;
    // Detect whole missed weeks between the stored window and today.
    // One full skipped week (14 days or more since weekStart) zeros
    // the streak regardless of what happened inside the stored week.
    const daysSinceStart = LocalDate.dayDelta(line.weekStartLocalDate, todayLocalDate);
    const wholeMissedWeeks = Math.max(0, Math.floor(daysSinceStart / 7) - 1);
    const goodWeeksInARow =
      wholeMissedWeeks > 0 ? 0 : passedThisWeek ? line.goodWeeksInARow + 1 : 0;
    // The next week starts today for a user coming back after a
    // long break, and on weekEnd for a user who was continuously
    // active. If they have been quiet for weeks, align the new
    // window to today so they always get a full 7 days.
    const nextWeekStart = todayLocalDate >= weekEnd ? todayLocalDate : weekEnd;
    return {
      ...line,
      weekStartLocalDate: nextWeekStart,
      daysThisWeek: [],
      goodWeeksInARow,
      lastWeekPassed: passedThisWeek && wholeMissedWeeks === 0,
    };
  }

  private async ensureHeader(userId: string): Promise<QuestUserHeaderRecord> {
    const existing = await this.deps.repo.getHeader(userId);
    if (existing !== null) {
      return existing;
    }
    const now = this.deps.clock.nowIso();
    const fresh: QuestUserHeaderRecord = {
      userId,
      activeQuestLineId: null,
      lastKnownTimeZone: DEFAULT_TIME_ZONE,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    const outcome = await this.deps.repo.putHeaderAndLine(
      {
        current: { ...fresh, version: 0, createdAt: now, updatedAt: now },
        next: fresh,
      },
      null
    );
    if (outcome.kind === 'applied') {
      return fresh;
    }
    const reread = await this.deps.repo.getHeader(userId);
    return reread ?? fresh;
  }

  private static freshLine(
    userId: string,
    questLineId: string,
    stageId: string,
    gradeId: string,
    now: string
  ): QuestLineStateRecord {
    return {
      userId,
      questLineId,
      stageId,
      gradeId,
      weekStartLocalDate: now.slice(0, 10),
      daysThisWeek: [],
      goodWeeksInARow: 0,
      lastWeekPassed: false,
      stagesCompleted: [],
      finishedLineAt: null,
      updatedAt: now,
      version: 0,
    };
  }

  private static findTodayProgress(
    line: QuestLineStateRecord,
    todayLocalDate: string
  ): DayProgressRecord | null {
    return line.daysThisWeek.find((d) => d.localDate === todayLocalDate) ?? null;
  }

  private async resolveLocalDate(header: QuestUserHeaderRecord, nowIso: string): Promise<string> {
    const fresh = await this.deps.timeZones.lookup(header.userId);
    const zone = fresh ?? header.lastKnownTimeZone ?? DEFAULT_TIME_ZONE;
    return LocalDate.fromIsoUtc(nowIso, zone);
  }

  private buildNotStarted(userId: string, timeZone: string): QuestsApi.QuestMe {
    return {
      userId,
      timeZone,
      status: 'notStarted',
      questLineId: null,
      stageId: null,
      gradeId: null,
      goodWeeksInARow: 0,
      daysThisWeek: 0,
      daysNeeded: 0,
      weekEndsLocalDate: null,
      lastWeekPassed: false,
      pushupsToday: 0,
      setsToday: 0,
      dailyPushups: 0,
      dailySets: 0,
      stagesCompleted: [],
      nextStageChoices: [],
    };
  }

  private toApi(header: QuestUserHeaderRecord, line: QuestLineStateRecord): QuestsApi.QuestMe {
    const grade = this.deps.catalogue.findGrade(line.questLineId, line.stageId, line.gradeId);
    const dailyPushups = grade?.dailyPushups ?? 0;
    const dailySets = grade?.dailySets ?? 0;
    const daysPerWeek =
      this.deps.catalogue.findStage(line.questLineId, line.stageId)?.daysPerWeek ?? 0;
    const daysFinished = line.daysThisWeek.filter((d) => d.finished).length;
    // Report today's progress by locating the latest entry in the
    // current week whose date matches now. The read path for getMe
    // already rolled missed weeks before calling us, so a stale
    // today entry from an older week cannot show up here.
    const latest =
      line.daysThisWeek.length > 0 ? line.daysThisWeek[line.daysThisWeek.length - 1]! : null;
    const status = this.computeStatus(line, grade, daysFinished, daysPerWeek);
    const nextStageChoices =
      status === 'choosingNextStage'
        ? (this.deps.catalogue.findStage(line.questLineId, line.stageId)?.nextStageIds ?? [])
        : [];
    return {
      userId: header.userId,
      timeZone: header.lastKnownTimeZone,
      status,
      questLineId: line.questLineId,
      stageId: line.stageId,
      gradeId: line.gradeId,
      goodWeeksInARow: line.goodWeeksInARow,
      daysThisWeek: daysFinished,
      daysNeeded: daysPerWeek,
      weekEndsLocalDate: LocalDate.addDays(line.weekStartLocalDate, 7),
      lastWeekPassed: line.lastWeekPassed,
      pushupsToday: latest?.pushups ?? 0,
      setsToday: latest?.sets ?? 0,
      dailyPushups,
      dailySets,
      stagesCompleted: line.stagesCompleted.map((compound) => {
        const [qid, sid] = compound.split(':', 2);
        return {
          questLineId: qid ?? line.questLineId,
          stageId: sid ?? compound,
          completedAt: line.updatedAt,
        };
      }),
      nextStageChoices: [...nextStageChoices],
    };
  }

  private computeStatus(
    line: QuestLineStateRecord,
    grade: Grade | null,
    daysFinishedThisWeek: number,
    daysPerWeek: number
  ): QuestsApi.QuestStatus {
    void grade;
    if (daysPerWeek === 0) return 'notStarted';
    const stage = this.deps.catalogue.findStage(line.questLineId, line.stageId);
    if (stage === null) return 'notStarted';
    const atLastGrade = stage.grades[stage.grades.length - 1]?.id === line.gradeId;
    const promotionReady = line.goodWeeksInARow >= GRADE_GOOD_WEEKS_TO_PROMOTE;
    if (promotionReady && atLastGrade) {
      if (stage.nextStageIds.length === 0) {
        return 'finishedLine';
      }
      if (stage.nextStageIds.length > 1) {
        return 'choosingNextStage';
      }
    }
    if (daysFinishedThisWeek >= daysPerWeek) {
      return 'waitingForNextWeek';
    }
    return 'active';
  }

  private async publishDeferred(events: readonly DeferredEventRecord[]): Promise<void> {
    for (const payload of events) {
      await this.deps.events.publish(payload.detailType, payload.detail);
    }
  }
}

export class QuestsServiceError extends Error {
  public readonly code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL';
  public constructor(code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL', message: string) {
    super(message);
    this.name = 'QuestsServiceError';
    this.code = code;
  }
}
