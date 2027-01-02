import type { WorkoutKindStrategy } from './WorkoutKindStrategy.js';

/**
 * Lookup table for workout-kind strategies.
 *
 * Adding squats later is one new `WorkoutKindStrategy` class and
 * one call to {@link WorkoutKindRegistry.register}. The rules code
 * never grows an if-chain on `kind`.
 *
 * An unknown kind returns `null` rather than throwing; the service
 * logs the skip and moves on, so a mis-configured catalogue never
 * blocks the whole bus.
 */
export class WorkoutKindRegistry {
  private readonly byKind = new Map<string, WorkoutKindStrategy>();

  public register(strategy: WorkoutKindStrategy): void {
    this.byKind.set(strategy.kind, strategy);
  }

  public find(kind: string): WorkoutKindStrategy | null {
    return this.byKind.get(kind) ?? null;
  }
}
