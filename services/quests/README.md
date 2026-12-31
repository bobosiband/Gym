# quests service

The Gym quests service is the Duolingo-style path screen behind the
school stages: Kindergarten, Primary school, High school and
Bachelor's degree. Every grade has a daily target (push-ups,
sets, or a half-and-half mix) and a `daysPerWeek` count. Two good
weeks in a row promote the user to the next grade. Finishing the
last grade of a stage emits `quest.stage_completed.v1`, which the
achievements service turns into a stage badge.

The service owns the quest progress rows (DynamoDB), decides when a
day, a week or a stage is finished, and publishes three events for
the rest of the system to consume:

- `quest.day_completed.v1`
- `quest.week_completed.v1`
- `quest.stage_completed.v1`

Progress consumes the day and week events (small XP bonus plus
freezes). Achievements consumes the stage event (badge unlock).
The push-up counter and the web app are unaware of the service
until they decide to read it; nothing else in the system depends on
it existing.

## How work is counted

Every grade has `dailyPushups` and `dailySets`. A day finishes when
either target is met on its own, or when a half-and-half mix hits
the integer condition:

```
pushups * dailySets + sets * dailyPushups >= dailyPushups * dailySets
```

That is the only rule. `DayRule.isFinished` encodes it. The
service uses integer arithmetic throughout so a half-and-half mix
is exact.

Reps on a single push-up event are translated into push-up units by
`PushupStrategy`. A single gym-set event counts as one set, using
`GymSetStrategy`. Future exercise kinds plug in by implementing
`WorkoutKindStrategy` and registering with
`WorkoutKindRegistry`; the rules and promotion engine stay
unchanged.

## Promotion math

The user is on one `(questLineId, stageId, gradeId)` at a time. The
stored line keeps:

- `weekStartLocalDate`: the local date the current week began on.
- `daysThisWeek`: the per-day progress since that date.
- `goodWeeksInARow`: consecutive good weeks already banked at the
  start of the current week. Zeroed when a week is missed.
- `lastWeekPassed`: whether the most recently rolled week was good.

A good week is one where at least `daysPerWeek` days finished. When
a `workout.logged.v1` event takes the current week past
`daysPerWeek`, the service publishes `quest.week_completed.v1`
and checks `goodWeeksInARow + 1 >= 2`:

- If promotion fires and the user is not on the last grade, the
  grade pointer moves to the next grade in the same stage and the
  week resets.
- If the user is on the last grade of the stage,
  `quest.stage_completed.v1` is published and
  `stagesCompleted` gains `questLineId:stageId`.
- A stage with exactly one `nextStageIds` entry auto-advances to
  that stage's first grade.
- A stage with zero `nextStageIds` sets `finishedLineAt` to now.
- A stage with multiple `nextStageIds` keeps the user on the last
  grade; `getMe` reports `choosingNextStage` and
  `nextStageChoices` lists the ids until the user calls
  `PUT /quests/me/position`.

## Idempotency and consistency

Writes go through `DynamoQuestRepository.applyWorkout`, which
bundles the header row, the active line row, and a processed-event
row into a single `TransactWriteItems`. Each row carries a `version`
and a `ConditionExpression` checks it. On conflict the service
re-reads and retries up to `MAX_WRITE_ATTEMPTS = 5`. On duplicate
`eventId` the processed-event row already exists and the service
replays the stored `deferredEvents` instead of recomputing, so the
user never pays a bonus twice.

Local dates are resolved against the user's time zone via
`HttpTimeZoneLookup`, which signs a SigV4 request to the progress
service's internal route. The time zone is cached on the user's
header row as `lastKnownTimeZone`.

## Adding another degree, a master's, a PhD or a whole new line

The catalogue is pure data in `src/catalogue/data/schoolLine.ts`.
To extend the School line with a `master's` and a `PhD` after the
bachelor's:

1. Open `src/catalogue/data/schoolLine.ts`.
2. In the `bachelor` stage, change `nextStageIds: []` to
   `nextStageIds: ['masters']`.
3. Append two more stages to the `stages` array:

```ts
{
  id: 'masters',
  title: "Master's degree",
  daysPerWeek: 5,
  dailyBonusGains: 50,
  badgeId: 'stage-masters',
  graduation: true,
  nextStageIds: ['phd'],
  grades: [
    { id: 'masters-1', title: 'Year 1', dailyPushups: 110, dailySets: 13 },
    { id: 'masters-2', title: 'Year 2', dailyPushups: 120, dailySets: 14 },
  ],
},
{
  id: 'phd',
  title: 'PhD',
  daysPerWeek: 5,
  dailyBonusGains: 60,
  badgeId: 'stage-phd',
  graduation: true,
  nextStageIds: [],
  grades: [
    { id: 'phd-1', title: 'Year 1', dailyPushups: 130, dailySets: 15 },
    { id: 'phd-2', title: 'Year 2', dailyPushups: 140, dailySets: 16 },
    { id: 'phd-3', title: 'Year 3', dailyPushups: 150, dailySets: 17 },
  ],
},
```

4. Add matching badges in `services/achievements/src/badges/BadgeCatalogue.ts`
   with `kind: 'stage'` and the compound id
   `school:masters` / `school:phd`.
5. Run the quests tests. The promotion, stage-event and auto-advance
   paths are already covered by
   `tests/quests/QuestsExtensibility.test.ts`; adding stages does not
   touch any rule class.

To add a fork (two degrees after high school):

1. Change `high-school.nextStageIds` from `['bachelor']` to
   `['bachelor-arts', 'bachelor-science']`.
2. Add both new stages with their own grades.
3. The engine already treats a stage with multiple next stages as
   `choosingNextStage`; the web client renders the fork and the
   user picks via `PUT /quests/me/position`.

To add a whole second quest line (for example an `athlete` path
alongside `school`):

1. Create `src/catalogue/data/athleteLine.ts` exporting a
   `QuestLine` constant.
2. Add it to `DefaultQuestLineCatalogueFactory.create` next to
   `SCHOOL_LINE`.
3. The catalogue validator rejects duplicate ids, cycles and
   zero-work grades, so a malformed line fails at startup. See
   `tests/quests/QuestLineCatalogue.test.ts` for the shapes that
   are and are not accepted.

## HTTP routes

All routes live on the quests API Gateway behind a JWT verifier
that trusts the auth service's JWKS. See
`docs/swagger/quests.yaml` for the OpenAPI spec.

- `GET /health`: liveness.
- `GET /quests/lines`: catalogue listing.
- `GET /quests/me`: authenticated per-user state. Rolls missed
  weeks before responding.
- `PUT /quests/me/position`: authenticated. Moves the user to a
  `(questLineId, stageId, gradeId)`. Bonus-paid state on today's
  entry is preserved so changing grade cannot be used to re-earn
  the daily bonus.

## Events in and out

In:

- `workout.logged.v1` from the logging service (via an
  EventBridge rule in this stack).

Out (source `gym.quests`):

- `quest.day_completed.v1` when a day's target flips to met.
- `quest.week_completed.v1` when the current week's `daysPerWeek`
  target flips to met.
- `quest.stage_completed.v1` when the last grade of a stage
  promotes.

## Local development

```
pnpm --filter @gym/quests typecheck
pnpm --filter @gym/quests lint
pnpm --filter @gym/quests test
```

The service never reads another service's database. The only
inter-service call is a SigV4-signed GET to the progress
`/internal/progress/today/{userId}` route, scoped to that single
route in the IAM policy attached to the consumer Lambda.
