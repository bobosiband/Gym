import { GymSetStrategy } from './GymSetStrategy.js';
import { PushupStrategy } from './PushupStrategy.js';
import { WorkoutKindRegistry } from './WorkoutKindRegistry.js';

/**
 * Builds the default workout-kind registry. Register a new strategy
 * here when a new exercise ships.
 */
export class DefaultWorkoutKindRegistryFactory {
  private constructor() {
    // utility class; never instantiated
  }

  public static create(): WorkoutKindRegistry {
    const registry = new WorkoutKindRegistry();
    registry.register(new PushupStrategy());
    registry.register(new GymSetStrategy());
    return registry;
  }
}
