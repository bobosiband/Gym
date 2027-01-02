# Event catalogue

Every event flowing through EventBridge is listed here and versioned. The authoritative schemas live in `packages/contracts/src/events/`. This document is a human-readable index; it does not declare types.

## Versioning rule

Any change to an event schema is a **breaking change** and needs explicit owner approval before merging. Breaking changes bump the version in the event name (for example, `workout.logged.v1` to `workout.logged.v2`) and the two versions coexist until every consumer has migrated. The old version is only removed after the owner confirms.

## Published events

### user.registered.v1

- **Emitted by.** `services/auth`
- **Emitted when.** A new user record is successfully written to DynamoDB during sign-up. Not re-emitted when `/auth/register` is called again for an already existing account (verified or not), so consumers can treat the event as a true creation signal.
- **Consumed by.** None in Stage 2. Reserved for later services (for example `services/progress` to seed a zero-XP record on first registration).
- **Schema.** `packages/contracts/src/events/userRegistered.v1.ts`.
- **Payload.** `eventId` (UUID v4, idempotency key), `userId` (same subject that appears in access tokens), `registeredAt` (ISO 8601 UTC).

### workout.logged.v1

- **Emitted by.** `services/logging`
- **Emitted when.** A set, rep count, or push-up count is successfully persisted to the workouts table, after the row commit and before the HTTP response is returned. On a retry of a request with the same `Idempotency-Key`, the service re-publishes with the same `eventId` so consumers dedupe cleanly on the bus.
- **Consumed by.** `services/progress` (AWS Lambda, EventBridge rule in `infra/progress`) and `services/achievements` (via the `services/achievements-forwarder` Lambda in `infra/achievements-forwarder`: EventBridge rule forwards the event to the achievements Cloudflare Worker's `POST /events`). Reserved for `services/stats`, `services/planner`, and `services/reminders` from later stages.
- **Schema.** `packages/contracts/src/events/workoutLogged.v1.ts`.
- **Payload.**
  - `eventId` (UUID, idempotency key).
  - `userId` (same subject that appears in access tokens).
  - `workoutId` (UUID, matches the stored record).
  - `loggedAt` (ISO 8601 UTC, set by the service clock).
  - `exerciseId` (opaque identifier into `services/catalogue`; logging does not read catalogue's database).
  - `kind` (`"set"` or `"pushup"`).
  - `reps` (positive integer, 1 to 10 000).
  - `weightKg` (optional, 0 to 10 000).
  - `durationSeconds` (optional, positive integer, 1 to 86 400).

### progress.level_up.v1

- **Emitted by.** `services/progress`
- **Emitted when.** A user's cumulative XP crosses one or more level thresholds inside a single `workout.logged.v1` consumption. `previousLevel` records the level immediately before the crossing so a consumer can compute how many levels were crossed in a batch.
- **Consumed by.** `services/achievements` via `services/achievements-forwarder` (same EventBridge rule as `workout.logged.v1`).
- **Schema.** `packages/contracts/src/events/progressLevelUp.v1.ts`.
- **Payload.** `eventId` (UUID), `userId`, `previousLevel`, `newLevel`, `xpTotal`, `occurredAt` (ISO 8601 UTC).

### streak.broken.v1

- **Emitted by.** `services/progress`
- **Emitted when.** A counted day arrives more than one calendar day after the user's `lastActiveLocalDate` and the stored freeze balance cannot cover the gap. `previousStreakDays` is at least `1` because a never-started streak never emits this event.
- **Consumed by.** None in Stage 3. Reserved for `services/reminders` (nudge the user) and `services/achievements` (reset streak-based badges).
- **Schema.** `packages/contracts/src/events/streakBroken.v1.ts`.
- **Payload.** `eventId` (UUID), `userId`, `previousStreakDays`, `missedDays`, `occurredAt`.

### streak.frozen.v1

- **Emitted by.** `services/progress`
- **Emitted when.** A counted day arrives more than one calendar day after the user's `lastActiveLocalDate` and the stored freeze balance covers every missed day. The service decrements the freeze balance by `missedDays` before emitting.
- **Consumed by.** None in Stage 3. Reserved for `services/reminders` (surface the freeze-used notification) and `services/achievements`.
- **Schema.** `packages/contracts/src/events/streakFrozen.v1.ts`.
- **Payload.** `eventId` (UUID), `userId`, `streakDaysAfter`, `missedDays`, `remainingFreezes`, `occurredAt`.

### quest.day_completed.v1

- **Emitted by.** `services/quests`
- **Emitted when.** A user first finishes their current grade's daily work on a local date. Idempotent on `(userId, localDate, questLineId)`; the service writes the dedupe row atomically with its own state.
- **Consumed by.** `services/progress` (adds the bonus gains and marks the day active for the streak). Reserved for `services/achievements` for stage-roll-up stats later.
- **Schema.** `packages/contracts/src/events/questDayCompleted.v1.ts`.
- **Payload.** `eventId` (UUID), `userId`, `questLineId`, `stageId`, `gradeId`, `localDate`, `bonusGains` (0-1000), `occurredAt`.

### quest.week_completed.v1

- **Emitted by.** `services/quests`
- **Emitted when.** A user reaches the days-per-week target inside the current 7-day window.
- **Consumed by.** `services/progress` (grants freezes up to the service cap).
- **Schema.** `packages/contracts/src/events/questWeekCompleted.v1.ts`.
- **Payload.** `eventId`, `userId`, `questLineId`, `stageId`, `gradeId`, `weekStartLocalDate`, `freezesGranted` (0-4), `occurredAt`.

### quest.stage_completed.v1

- **Emitted by.** `services/quests`
- **Emitted when.** A user finishes the last grade of a stage. `graduation` is `true` only when the stage is the primary end of the line (today the bachelor's degree).
- **Consumed by.** `services/achievements` via the forwarder: the matching `StageCompletedBadgeRule` row unlocks a stage badge once.
- **Schema.** `packages/contracts/src/events/questStageCompleted.v1.ts`.
- **Payload.** `eventId`, `userId`, `questLineId`, `stageId`, `graduation`, `occurredAt`.

## Reserved event names

Reserve the following names so later contributors do not use them for unrelated purposes:

- `achievement.awarded.v1`
- `plan.generated.v1`
- `plan.completed.v1`

Each will be added here with a full definition when its emitting service is built.

## Services that do not emit or consume events

Not every service is an event producer or consumer. Listed for completeness so later contributors do not add rows above for them by mistake:

- `services/catalogue` (built in Stage 2). Read-only HTTP service over Cloudflare D1. Does not publish or consume events.

## Delivery to Cloudflare Workers

Two of our services (`achievements`, `catalogue`, `media`, `progress`
stage 3 mirror) run on Cloudflare Workers, not AWS Lambda, so they
cannot subscribe directly to an EventBridge rule. The project uses a
dedicated AWS Lambda forwarder per worker (currently just
`services/achievements-forwarder`) that:

1. Receives the EventBridge event.
2. Reads the shared secret `INTERNAL_EVENTS_KEY` from SSM (cached per
   warm container).
3. POSTs `{detailType, detail}` to the worker's `/events` endpoint
   with the `X-Internal-Events-Key` header.
4. Retries on 5xx or network error (EventBridge rule target retries)
   and skips retry on 4xx (the forwarder catches and swallows so the
   rule does not re-send).

An earlier plan called for an EventBridge API Destination to POST
directly without a Lambda. AWS pricing lists API Destinations at
**0.20 USD per million invocations** (see
<https://aws.amazon.com/eventbridge/pricing/>), so a Lambda +
EventBridge rule is strictly cheaper at our scale and stays inside
the free tier. The forwarder pattern is also easier to observe
(CloudWatch logs per event) and easier to extend (one place to
toggle a worker off).

## Rules for emitting services

- Events are facts, not commands. Name them in past tense: `workout.logged`, not `log.workout`.
- Include `userId` and a UTC timestamp on every event.
- Never put raw camera data, personally identifying information beyond `userId`, or payment data on the bus. This project has no payments; if that changes, revisit this rule with the owner first.
- Idempotency key: consumers must tolerate duplicate deliveries. Include an `eventId` (UUID v7 or similar) on every event.
