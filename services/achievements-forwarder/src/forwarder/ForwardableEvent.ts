/**
 * Minimal subset of an EventBridge envelope the achievements worker
 * accepts at `POST /events`. The worker already does strict schema
 * validation of the detail payload, so the forwarder only has to
 * pass the envelope through verbatim.
 */
export interface ForwardableEvent {
  readonly detailType: string;
  readonly detail: unknown;
}

/** Event detail-types the forwarder accepts. Anything else is ignored. */
export const FORWARDABLE_DETAIL_TYPES: ReadonlySet<string> = new Set([
  'workout.logged.v1',
  'progress.level_up.v1',
  'quest.stage_completed.v1',
]);
