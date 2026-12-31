import type { Grade, QuestLine, Stage } from '@gym/contracts/api/quests';

/**
 * Promoted the two in-contract types out so they stay stable even
 * when the quest line data moves between files.
 */
export type { Grade, QuestLine, Stage };

/**
 * Hard cap on how many finished days in a row make a grade complete.
 * The design calls for two good weeks in a row. Named here so a
 * later tuning pass is a one-line change.
 */
export const GRADE_GOOD_WEEKS_TO_PROMOTE = 2;

/**
 * Catalogue of quest lines, indexed by id. The data is loaded once
 * at startup and validated:
 *
 *  - No duplicate ids anywhere.
 *  - Every `nextStageIds` entry resolves to a stage in the same
 *    line.
 *  - No cycles between stages.
 *  - Every grade has at least one of `dailyPushups > 0` or
 *    `dailySets > 0`.
 *  - Every stage has at least one grade.
 *  - `daysPerWeek >= 1`.
 *
 * A failure at any of those raises at service startup; `validate()`
 * is called by {@link DefaultQuestLineCatalogueFactory}. Tests that
 * exercise custom lines (two degrees after high school, a master's
 * stage, a second quest line) call `validate()` directly.
 */
export class QuestLineCatalogue {
  private readonly byId: Map<string, QuestLine>;

  public constructor(lines: readonly QuestLine[]) {
    this.byId = new Map();
    for (const line of lines) {
      this.byId.set(line.id, line);
    }
  }

  public list(): readonly QuestLine[] {
    return Array.from(this.byId.values());
  }

  public find(id: string): QuestLine | null {
    return this.byId.get(id) ?? null;
  }

  public findStage(lineId: string, stageId: string): Stage | null {
    const line = this.find(lineId);
    if (line === null) return null;
    return line.stages.find((s) => s.id === stageId) ?? null;
  }

  public findGrade(lineId: string, stageId: string, gradeId: string): Grade | null {
    const stage = this.findStage(lineId, stageId);
    if (stage === null) return null;
    return stage.grades.find((g) => g.id === gradeId) ?? null;
  }

  /**
   * Return the ordered list of grades that make up a stage.
   */
  public gradesOf(lineId: string, stageId: string): readonly Grade[] {
    const stage = this.findStage(lineId, stageId);
    if (stage === null) return [];
    return stage.grades;
  }

  /**
   * Return the grade right after `gradeId` inside the same stage,
   * or `null` if `gradeId` is the stage's last grade.
   */
  public nextGradeInStage(lineId: string, stageId: string, gradeId: string): Grade | null {
    const grades = this.gradesOf(lineId, stageId);
    const idx = grades.findIndex((g) => g.id === gradeId);
    if (idx < 0 || idx === grades.length - 1) return null;
    return grades[idx + 1] ?? null;
  }

  /**
   * Throw if the catalogue is malformed. Called at construction by
   * `DefaultQuestLineCatalogueFactory.create` and by tests that
   * supply ad-hoc data.
   */
  public static validate(lines: readonly QuestLine[]): void {
    const lineIds = new Set<string>();
    for (const line of lines) {
      if (lineIds.has(line.id)) {
        throw new Error(`QuestLineCatalogue: duplicate quest line id "${line.id}"`);
      }
      lineIds.add(line.id);
      QuestLineCatalogue.validateLine(line);
    }
  }

  private static validateLine(line: QuestLine): void {
    if (line.stages.length === 0) {
      throw new Error(`QuestLineCatalogue: line "${line.id}" has no stages`);
    }
    const stageIds = new Set<string>();
    for (const stage of line.stages) {
      if (stageIds.has(stage.id)) {
        throw new Error(
          `QuestLineCatalogue: duplicate stage id "${stage.id}" in line "${line.id}"`
        );
      }
      stageIds.add(stage.id);
      QuestLineCatalogue.validateStage(line, stage);
    }
    for (const stage of line.stages) {
      for (const next of stage.nextStageIds) {
        if (!stageIds.has(next)) {
          throw new Error(
            `QuestLineCatalogue: stage "${stage.id}" in line "${line.id}" points at unknown next stage "${next}"`
          );
        }
      }
    }
    QuestLineCatalogue.rejectCycles(line);
  }

  private static validateStage(line: QuestLine, stage: Stage): void {
    if (stage.daysPerWeek < 1) {
      throw new Error(
        `QuestLineCatalogue: stage "${stage.id}" in line "${line.id}" has daysPerWeek < 1`
      );
    }
    if (stage.grades.length === 0) {
      throw new Error(
        `QuestLineCatalogue: stage "${stage.id}" in line "${line.id}" has no grades`
      );
    }
    const gradeIds = new Set<string>();
    for (const grade of stage.grades) {
      if (gradeIds.has(grade.id)) {
        throw new Error(
          `QuestLineCatalogue: duplicate grade id "${grade.id}" in stage "${stage.id}" of line "${line.id}"`
        );
      }
      gradeIds.add(grade.id);
      if (grade.dailyPushups <= 0 && grade.dailySets <= 0) {
        throw new Error(
          `QuestLineCatalogue: grade "${grade.id}" in stage "${stage.id}" has zero daily work`
        );
      }
    }
  }

  private static rejectCycles(line: QuestLine): void {
    const colours = new Map<string, 'white' | 'grey' | 'black'>();
    for (const stage of line.stages) {
      colours.set(stage.id, 'white');
    }
    const visit = (stageId: string): void => {
      const state = colours.get(stageId);
      if (state === 'grey') {
        throw new Error(
          `QuestLineCatalogue: cycle through stage "${stageId}" in line "${line.id}"`
        );
      }
      if (state === 'black') {
        return;
      }
      colours.set(stageId, 'grey');
      const stage = line.stages.find((s) => s.id === stageId);
      if (stage !== undefined) {
        for (const next of stage.nextStageIds) {
          visit(next);
        }
      }
      colours.set(stageId, 'black');
    };
    for (const stage of line.stages) {
      visit(stage.id);
    }
  }
}
