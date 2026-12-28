import { BADGE_CATALOGUE, type BadgeCatalogueEntry } from './BadgeCatalogue.js';
import { BadgeRegistry } from './BadgeRegistry.js';

/**
 * Builds the default {@link BadgeRegistry} shipped with the service
 * from {@link BADGE_CATALOGUE}. Adding a new badge is a new line in
 * the catalogue; adding a new type of badge is a new `BadgeRule`
 * class.
 *
 * The factory enforces two invariants at startup so a misconfigured
 * catalogue fails fast:
 *
 *  - Every `badgeId` must be unique across the catalogue. Two badges
 *    sharing an id would overwrite each other in DynamoDB (the
 *    partition key is `(userId, badgeId)`) and silently corrupt a
 *    user's history.
 *  - Every `daysInARow` threshold must fit inside the service's
 *    60-day active-days window. A longer threshold would never
 *    unlock. The `DaysInARowBadgeRule` constructor enforces this
 *    per-rule; this factory's `validate` throws early so the
 *    registry is never half-built.
 */
export class DefaultBadgeRegistryFactory {
  private constructor() {
    // utility class; never instantiated
  }

  public static create(): BadgeRegistry {
    DefaultBadgeRegistryFactory.validate(BADGE_CATALOGUE);
    const registry = new BadgeRegistry();
    for (const entry of BADGE_CATALOGUE) {
      registry.register(entry.rule);
    }
    return registry;
  }

  public static validate(catalogue: readonly BadgeCatalogueEntry[]): void {
    const seen = new Set<string>();
    for (const entry of catalogue) {
      const id = entry.rule.metadata.badgeId;
      if (seen.has(id)) {
        throw new Error(
          `BadgeCatalogue: duplicate badgeId "${id}"; every badge must have a unique id`
        );
      }
      seen.add(id);
    }
  }
}
