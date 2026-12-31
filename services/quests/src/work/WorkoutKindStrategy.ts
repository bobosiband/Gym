/**
 * The quantities one `workout.logged.v1` event contributes to a
 * quest grade's daily work. Separated per strategy so each kind of
 * exercise owns its own interpretation of the raw event.
 */
export interface SchoolWorkContribution {
  readonly pushups: number;
  readonly sets: number;
}

/**
 * Strategy that maps one `workout.logged.v1` event to the amount of
 * school work it represents. Each kind of workout owns its own
 * strategy; adding squats or any other exercise later is one new
 * class and one registration, with no edits to the rules.
 */
export interface WorkoutKindStrategy {
  readonly kind: string;
  translate(event: {
    readonly kind: string;
    readonly reps: number;
  }): SchoolWorkContribution;
}
