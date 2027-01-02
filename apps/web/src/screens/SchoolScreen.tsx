import { useCallback, useEffect, useMemo, useState } from 'react';
import type { QuestsApi } from '@gym/contracts';

import { useAppDependencies } from '../app/AppContext.js';

/**
 * Duolingo-style quest path screen.
 *
 * Reads the quest catalogue and the signed-in user's current
 * position, renders a vertical path of stages with their grades,
 * and lets the user pick where they are. Changing grade shows a
 * warning before it commits so the user does not reset their
 * good-weeks count by accident.
 *
 * Hidden entirely when `VITE_QUESTS_API_URL` is unset; see
 * `Env.load`.
 */
export function SchoolScreen(): JSX.Element {
  const { questsApi, authorized } = useAppDependencies();
  const [lines, setLines] = useState<readonly QuestsApi.QuestLine[]>([]);
  const [me, setMe] = useState<QuestsApi.QuestMe | null>(null);
  const [reportCards, setReportCards] = useState<readonly QuestsApi.ReportCard[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<null | {
    questLineId: string;
    stageId: string;
    gradeId: string;
    stageTitle: string;
    gradeTitle: string;
  }>(null);

  const refresh = useCallback(async () => {
    if (questsApi === null) return;
    try {
      const [linesResponse, meResponse, cardsResponse] = await Promise.all([
        questsApi.getLines(),
        authorized.run((accessToken) => questsApi.getMe(accessToken)),
        authorized.run((accessToken) => questsApi.listReportCards(accessToken)),
      ]);
      setLines(linesResponse.lines);
      setMe(meResponse.me);
      setReportCards(cardsResponse.reportCards);
    } catch {
      setLoadError('Could not load your quest line. Try again.');
    }
  }, [authorized, questsApi]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const commitPosition = useCallback(
    async (questLineId: string, stageId: string, gradeId: string) => {
      if (questsApi === null) return;
      setPending(`${questLineId}:${stageId}:${gradeId}`);
      try {
        const response = await authorized.run((accessToken) =>
          questsApi.setPosition(accessToken, { questLineId, stageId, gradeId })
        );
        setMe(response.me);
        setLoadError(null);
      } catch {
        setLoadError('Could not change your grade. Try again.');
      } finally {
        setPending(null);
        setConfirming(null);
      }
    },
    [authorized, questsApi]
  );

  const onPickGrade = useCallback(
    (line: QuestsApi.QuestLine, stage: QuestsApi.Stage, grade: QuestsApi.Grade) => {
      const isNew = me === null || me.gradeId === null;
      const isCurrent =
        me?.questLineId === line.id && me.stageId === stage.id && me.gradeId === grade.id;
      if (isCurrent) return;
      if (isNew) {
        void commitPosition(line.id, stage.id, grade.id);
        return;
      }
      setConfirming({
        questLineId: line.id,
        stageId: stage.id,
        gradeId: grade.id,
        stageTitle: stage.title,
        gradeTitle: grade.title,
      });
    },
    [commitPosition, me]
  );

  const completedStageIds = useMemo(() => {
    const set = new Set<string>();
    if (me !== null) {
      for (const entry of me.stagesCompleted) {
        set.add(`${entry.questLineId}:${entry.stageId}`);
      }
    }
    return set;
  }, [me]);

  if (questsApi === null) {
    return (
      <section aria-labelledby="school-title">
        <h1 id="school-title">School</h1>
        <p>Quests are not available on this build.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="school-title" className="school-screen">
      <h1 id="school-title">School</h1>
      {loadError !== null ? (
        <p role="alert" className="form-error">
          {loadError}
        </p>
      ) : null}
      {me !== null && me.status === 'finishedLine' ? (
        <p className="school-celebration" role="status">
          Cap and gown earned. You have finished the school line.
        </p>
      ) : null}
      {reportCards.length > 0 ? (
        <section className="school-report-cards" aria-labelledby="report-cards-title">
          <h2 id="report-cards-title">Report cards</h2>
          <ul>
            {reportCards.map((card) => (
              <li key={`${card.questLineId}:${card.stageId}`}>
                <strong>{card.stageTitle}</strong>
                <span>
                  {' '}
                  finished on {card.completedAt.slice(0, 10)}
                  {card.graduation ? ' (graduation)' : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {lines.map((line) => (
        <section key={line.id} className="school-line">
          <h2>{line.title}</h2>
          <ol className="school-stages">
            {line.stages.map((stage) => {
              const isCompleted = completedStageIds.has(`${line.id}:${stage.id}`);
              const isCurrent = me?.stageId === stage.id && me.questLineId === line.id;
              return (
                <li
                  key={stage.id}
                  className={`school-stage ${isCurrent ? 'current' : ''} ${
                    isCompleted ? 'completed' : ''
                  }`}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <header className="school-stage-header">
                    <h3>{stage.title}</h3>
                    <p className="school-stage-subtitle">
                      {stage.daysPerWeek} good days per week to pass. Two good weeks in a row
                      promote you.
                    </p>
                  </header>
                  <ol className="school-grades">
                    {stage.grades.map((grade) => {
                      const key = `${line.id}:${stage.id}:${grade.id}`;
                      const isCurrentGrade = isCurrent && me?.gradeId === grade.id;
                      return (
                        <li key={grade.id} className="school-grade">
                          <button
                            type="button"
                            className={`school-grade-button ${isCurrentGrade ? 'current' : ''}`}
                            onClick={() => onPickGrade(line, stage, grade)}
                            disabled={pending !== null}
                            aria-pressed={isCurrentGrade}
                          >
                            <span className="school-grade-title">{grade.title}</span>
                            <span className="school-grade-targets">
                              {grade.dailyPushups} push-ups or {grade.dailySets} sets a day
                            </span>
                            {pending === key ? (
                              <span aria-live="polite" className="school-pending">
                                Saving...
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {confirming !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-grade-title"
          className="school-modal"
        >
          <div className="school-modal-content">
            <h2 id="change-grade-title">Change grade?</h2>
            <p>
              Moving to {confirming.stageTitle}, {confirming.gradeTitle} resets your two good weeks
              in a row. You will keep the stages you have already finished.
            </p>
            <div className="school-modal-actions">
              <button
                type="button"
                onClick={() =>
                  void commitPosition(
                    confirming.questLineId,
                    confirming.stageId,
                    confirming.gradeId
                  )
                }
                disabled={pending !== null}
              >
                Yes, change grade
              </button>
              <button type="button" onClick={() => setConfirming(null)} disabled={pending !== null}>
                Keep my place
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
