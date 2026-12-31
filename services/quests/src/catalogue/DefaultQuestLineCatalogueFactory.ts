import type { QuestLine } from './QuestLineCatalogue.js';
import { QuestLineCatalogue } from './QuestLineCatalogue.js';
import { SCHOOL_LINE } from './data/schoolLine.js';

/**
 * Builds the default catalogue shipped with the service. Validates
 * the data at construction so a malformed catalogue fails the
 * Lambda cold start rather than booting into a broken state.
 */
export class DefaultQuestLineCatalogueFactory {
  private constructor() {
    // utility class; never instantiated
  }

  public static create(): QuestLineCatalogue {
    const lines: readonly QuestLine[] = [SCHOOL_LINE];
    QuestLineCatalogue.validate(lines);
    return new QuestLineCatalogue(lines);
  }
}
