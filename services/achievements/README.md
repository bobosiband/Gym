# `@gym/achievements`

Stage 3 achievements service.

- Platform: Cloudflare Worker + D1.
- Consumes `workout.logged.v1` and `progress.level_up.v1` via an authenticated internal webhook. In production, `services/achievements-forwarder` (an AWS Lambda triggered by an EventBridge rule on the shared `gym-events` bus) is what calls the webhook.
- Emits `achievement.unlocked.v1` the first time a user satisfies a badge rule (idempotent on the natural key `(userId, badgeId)`).
- JWT-authenticated `GET /achievements` returns the caller's badges newest-first.

## Why Cloudflare

Consistent with `services/catalogue` and `services/media`: free tier, no cold-start billing, D1 is enough for the badge roll-up rows this service holds. The published event side is a `LoggingEventPublisher` today because no subscriber exists yet; architecture tracks `achievement.unlocked.v1` as a Stage 3 emission to prepare for one.

## Endpoints

| Method | Path                    | Auth                  | Purpose                                                 |
| ------ | ----------------------- | --------------------- | ------------------------------------------------------- |
| GET    | /health                 | none                  | Liveness probe.                                         |
| GET    | /achievements           | JWT (JWKS)            | Return the caller's unlocked badges, newest first.      |
| GET    | /achievements/catalogue | none                  | Every badge with its kind and threshold.                |
| POST   | /events                 | X-Internal-Events-Key | EventBridge-shaped envelope. Dispatches to the service. |

Full schema: `docs/swagger/achievements.yaml`. Core class map: `docs/uml/achievements/class.puml`. Event ingestion flow: `docs/uml/achievements/sequence-event-ingest.puml`.

## Badge rules

Four rule classes do all the work. Each one is constructed with a threshold and a frozen metadata triple (`badgeId`, `name`, `description`). Adding a new badge of an existing kind is a new line in `src/badges/BadgeCatalogue.ts`; a new kind of badge is a new `BadgeRule` class alongside the existing four.

| Type          | Rule class                | At     | Name                          |
| ------------- | ------------------------- | ------ | ----------------------------- |
| Workouts      | `WorkoutsLoggedBadgeRule` | 1      | `first-workout` (existing)    |
| Workouts      | `WorkoutsLoggedBadgeRule` | 10     | Double digits                 |
| Workouts      | `WorkoutsLoggedBadgeRule` | 50     | Regular                       |
| Workouts      | `WorkoutsLoggedBadgeRule` | 100    | Part of the furniture         |
| Total reps    | `TotalRepsBadgeRule`      | 100    | `total-reps-100` (existing)   |
| Total reps    | `TotalRepsBadgeRule`      | 500    | Warmed up                     |
| Total reps    | `TotalRepsBadgeRule`      | 1 000  | Four figures                  |
| Total reps    | `TotalRepsBadgeRule`      | 5 000  | Rep machine                   |
| Total reps    | `TotalRepsBadgeRule`      | 10 000 | Ten thousand club             |
| Days in a row | `DaysInARowBadgeRule`     | 7      | `seven-day-streak` (existing) |
| Days in a row | `DaysInARowBadgeRule`     | 14     | Two weeks strong              |
| Days in a row | `DaysInARowBadgeRule`     | 30     | Thirty straight               |
| Days in a row | `DaysInARowBadgeRule`     | 60     | No days off                   |
| Level         | `LevelReachedBadgeRule`   | 5      | `level-5` (existing)          |
| Level         | `LevelReachedBadgeRule`   | 10     | Perfect ten                   |
| Level         | `LevelReachedBadgeRule`   | 20     | Top shelf                     |

The four existing badges keep their exact ids, names and descriptions so nobody loses a badge or earns one twice after this migration. `DefaultBadgeRegistryFactory.validate` fails at startup if two catalogue entries share an id, and `DaysInARowBadgeRule` fails at construction if a threshold exceeds the 60-day active-days window the service keeps.

## Local date resolution

`AchievementService.handleWorkoutLogged` accepts an optional `timeZone` the forwarder reads from the progress service and attaches to each `workout.logged.v1`. The on-bus event schema stays unchanged; the Worker uses the zone when it is present and valid, and falls back to UTC otherwise. A Sydney workout at 11:00 local on summer time therefore counts as the correct local date for days-in-a-row badges.

## Backfill

Badges only count events the service received since the forwarder started delivering them. Older `workout.logged.v1` events are not backfilled.

## Idempotency

The webhook claims incoming `eventId`s in the `processed_events` table before dispatching. A retry with the same id is a no-op; the badge rows are protected a second time by the `(userId, badgeId)` primary key.

## Local development

```
wrangler d1 create gym-achievements        # one-off
# paste the returned database_id into wrangler.toml
pnpm --filter @gym/achievements db:migrate:local
pnpm --filter @gym/achievements dev
```

Run the test suite:

```
pnpm --filter @gym/achievements test
```

Tests run inside a Miniflare-backed Workers isolate with a real local D1 database, per the "no mocks for the database boundary" rule in `tests/README.md`.

## Deploy checklist

1. `wrangler d1 create gym-achievements` (returns a database id).
2. Paste the id into `wrangler.toml`.
3. `pnpm --filter @gym/achievements db:migrate:remote`.
4. `wrangler secret put INTERNAL_EVENTS_KEY` (generate a strong random string; share with whichever system forwards EventBridge events).
5. `pnpm --filter @gym/achievements deploy`.
6. Smoke test: `curl $WORKER_URL/health`.
