# Overnight report: 2026-12-28 school quests (Parts 1 to 5)

## What shipped (as pull requests, not yet merged)

Five stacked PRs cover the Duolingo-style school quest line end-to-end:

| PR  | Branch                    | Title                                                                     | Base                 |
| --- | ------------------------- | ------------------------------------------------------------------------- | -------------------- |
| 47  | `bongani/progress-atomic` | fix(progress): atomic writes with version guard and deferred-event replay | `main`               |
| 48  | `bongani/quest-events`    | feat(quests): quest event contracts and consumers                         | `main`               |
| 49  | `bongani/quests`          | feat(quests): service, infra, docs and tests for the school stages        | `main`               |
| 50  | `bongani/quests-web`      | feat(web): /school path screen, home quest card, and change-grade warning | `bongani/quests`     |
| 51  | `bongani/report-cards`    | feat(quests): immutable report cards persisted on stage completion        | `bongani/quests-web` |

PR 47 base is `main`; PR 48 base is `main`; PR 49 base is `main` (contains 47 + 48 + 49's work); PR 50 and 51 stack on top. Merging PR 51 brings all five parts.

### Part 1: `bongani/progress-atomic` (PR 47)

Progress service now writes with `TransactWriteItems` under a per-row `version` ConditionExpression. The processed-event claim, the state row and the daily summary commit together or not at all; a bounded retry loop handles conflict. On a publish failure after commit, the stored `deferredEvents` are replayed with the same event ids so events are at-least-once from the service and exactly-once from the consumer's point of view. Deletes `DynamoProcessedEventRepository` (merged into the DynamoDB write). Service tests: 54 passing including two new cases that cover the race and the republish-on-retry paths.

### Part 2: `bongani/quest-events` (PR 48)

Three new EventBridge events in `@gym/contracts`:

- `quest.day_completed.v1` (userId, questLineId, stageId, gradeId, localDate, bonusGains, occurredAt)
- `quest.week_completed.v1` (userId, questLineId, stageId, gradeId, weekStartLocalDate, freezesGranted, occurredAt)
- `quest.stage_completed.v1` (userId, questLineId, stageId, graduation, occurredAt)

Progress consumes the day and week events to award bonus XP (hard-capped) and grant freezes (double-capped by the event and `FreezeRules.grant`). Source check `gym.quests` guards against forged workloads. Achievements gets a new `StageCompletedBadgeRule` plus a `completedStagesJson` column (add-only D1 migration `0002_completed_stages.sql`) and four new catalogue rows: kindergarten, primary, high-school, bachelor's (cap and gown).

Tests: 5 new progress cases, stage-badge tests in achievements, forwarder integration test for the third detail-type. All 36 achievements, 54 progress, 18 forwarder tests pass.

### Part 3: `bongani/quests` (PR 49)

New service `services/quests`: HTTP API with `GET /health`, `GET /quests/lines`, `GET /quests/me`, `PUT /quests/me/position`, plus an EventBridge consumer for `workout.logged.v1`. One DynamoDB table (RETAIN, TTL) with the same TransactWriteItems pattern as progress: version-guarded header, line and processed-event rows commit together; conflicts retry; duplicate events replay stored deferred events so a bonus is never paid twice.

Rules:

- Day finish is the integer half-and-half rule: `pushups * dailySets + sets * dailyPushups >= dailyPushups * dailySets`. Push-ups and gym sets can be mixed; a half-and-half day finishes.
- Weeks run on a 7-day window from the user's picked-at local date. `goodWeeksInARow` accumulates when a week met `daysPerWeek` days; a missed week zeros it (iteration-safe: a 14-day gap resets even if the oldest week was good).
- Promotion fires when `goodWeeksInARow + 1 >= 2` on the week-just-passed event. On the last grade of a stage the service emits `quest.stage_completed.v1` in the same transaction, flips `stagesCompleted`, and either advances to the single next stage, finishes the line, or leaves the user in `choosingNextStage` when there are multiple next stages.
- Quest catalogue validator rejects duplicate ids, cycles, zero-work grades and `daysPerWeek < 1` at startup.

School line data (`services/quests/src/catalogue/data/schoolLine.ts`) encodes the four stages and the per-grade targets from the owner's brief:

| Stage             | Days/week | Grades        | Per-day target (push-ups / sets)         |
| ----------------- | --------- | ------------- | ---------------------------------------- |
| Kindergarten      | 3         | 1             | 10 / 2                                   |
| Primary school    | 3         | 6 (Year 1-6)  | 15/3, 20/3, 25/4, 30/4, 35/5, 40/5       |
| High school       | 4         | 6 (Year 7-12) | 45/6, 50/6, 55/7, 60/7, 65/8, 70/8       |
| Bachelor's degree | 5         | 3 (Year 1-3)  | 80/9, 90/10, 100/12 (graduation on last) |

Tests: 35 passing. Covers the half-and-half rule with each path (push-ups only, sets only, exact half mix, one rep short); duplicate event idempotency; Sydney midnight and DST changeover; the time-zone-change case where a bonus must not pay twice on one local date; missed-week reset; promotion within a stage; stage completion; extensibility through test-only data proving a second degree, a master's and a PhD after bachelor, and an entirely new line work without editing any rule class.

Infra `infra/quests` creates one DynamoDB table (deletion protection on, RETAIN), five Lambdas (no VPC), one HTTP API, one EventBridge rule, SSM parameters, and scopes `execute-api:Invoke` on `/internal/progress/today/{userId}` to the workout consumer Lambda only.

New shared package `@gym/sigv4-time-zone-lookup` factors the SigV4 time-zone client out of the achievements-forwarder so quests and the forwarder share one implementation.

### Part 4: `bongani/quests-web` (PR 50)

Browser surface:

- `QuestsApiClient` calling `GET /quests/lines`, `GET /quests/me`, `PUT /quests/me/position`.
- New optional env var `VITE_QUESTS_API_URL`; the shell hides every quest UI when it is unset.
- New `/school` route with `SchoolScreen`: stages top-to-bottom, grades listed inside each, current grade highlighted, picking a new grade opens a change-grade confirm dialog (the first pick skips the dialog so onboarding is one tap).
- `QuestHomeCard` on the home screen: current stage, grade, good-weeks-in-a-row and a progress bar toward the weekly target. Button through to `/school`.
- Removes the Level number tile from the streak panel per the owner's brief (level now lives inside the XP math only).
- 4 new SchoolScreen tests, 1 new RouteResolver case, HomeScreen fixture updated. Full suite 62 passing.

### Part 5: `bongani/report-cards` (PR 51)

Stage completion now writes an immutable report card row (sort key `REPORTCARD#<questLineId>#<stageId>`) inside the same `TransactWriteItems` that publishes `quest.stage_completed.v1`, under `attribute_not_exists(pk)` so a replayed event never overwrites or duplicates the card. New authenticated `GET /quests/me/report-cards` route and matching Lambda. Web client gains `listReportCards`; `/school` renders a report-cards section with stage title, completion date and a graduation flag.

Tests: 3 new report-card cases (empty on day one, one card per finished stage, replayed event does not duplicate). Full quests service suite 35 passing.

## What the owner needs to do next

PRs are open but not merged. Merge order matters only cosmetically (PR 51 already contains all five parts and can be merged first in a squash). Doing it staged keeps the history cleanly readable:

1. Merge PR 47 (progress-atomic) first; the other PRs build on its transactional-write pattern.
2. Deploy progress: `pnpm --filter infra-progress run diff` then `deploy`. Watch for a DynamoDB replace in the diff; if present stop and investigate (should be a pure in-place update).
3. Merge PR 48 (quest-events). Deploy progress again (new consumers), then run the D1 migration `services/achievements/migrations/0002_completed_stages.sql` with `wrangler d1 migrations apply gym-achievements --remote`. Deploy the achievements Worker. Deploy achievements-forwarder (now accepts the third detail-type).
4. Merge PR 49 (quests). `cd infra/quests && pnpm run diff`. Expect only CREATE operations. Deploy. Capture the API URL from the CDK output; put it into Vercel as `VITE_QUESTS_API_URL`.
5. Merge PR 50 (quests-web). Vercel will build automatically.
6. Merge PR 51 (report-cards). `cd infra/quests && pnpm run diff`. Expect: one new Lambda, one new API route, no table replacement. Deploy.

### Smoke test plan

Use a clearly named test user (for example `qa-quests-<timestamp>@test.local`) and clean up only their DynamoDB rows afterwards.

1. Register and verify the user via the auth service.
2. `GET /quests/lines` (public): confirm four stages and the correct per-grade target counts.
3. `GET /quests/me` with a bearer: status `notStarted`.
4. `PUT /quests/me/position` with `{school, kindergarten, kindergarten}`. Status becomes `active`.
5. `POST /workouts` to the logging service with 10 push-ups. Wait a few seconds for EventBridge to deliver `workout.logged.v1` to the quests consumer. `GET /quests/me` should now report `daysThisWeek: 1`, `pushupsToday: 10`.
6. Log two more days to complete week 1 and two days to finish week 2. The second-week Nth day should promote the user out of kindergarten and leave them on primary / year-1, emit `quest.stage_completed.v1`, award the kindergarten badge (`GET /achievements`), and write a report card (`GET /quests/me/report-cards`).
7. Change grade: `PUT /quests/me/position` with a different grade. The change-grade dialog fires in the UI; the response should show `goodWeeksInARow: 0`.
8. Cleanup: `aws dynamodb query` for the test user's pk, then `aws dynamodb delete-item` each returned sk. Do NOT drop the table.

### Known caveats

- The commit-lint CI check on PR 48 previously failed because the original commit's scope was `(quests,progress,achievements)` (comma breaks the Conventional Commits regex). Rewrote the message to `feat(quests): ...` and force-pushed. CI re-runs green on the amended SHA.
- Prettier failures across PRs 49 to 51 were fixed by running `pnpm exec prettier --write .` on each branch and adding a `style(quests): apply prettier formatting` commit. Each PR carries its own prettier commit so it is green independently.
- The `apps/web` typecheck previously failed on BadgesPanel because the `BadgeKind` record did not cover the new `stage` kind; added `stage: 'School'` to the record in Part 4.
- Pre-existing issue, unrelated: `pnpm --filter @gym/logging typecheck` reports missing `@gym/exercise-core` and `@gym/exercise-pushup` modules in `tests/logging/support/buildLoggingService.ts`. The logging tests themselves still pass. Confirmed this failure exists on `origin/main` before this branch.

### Zero-cost confirmation

- Only added resources: one DynamoDB table (quests), five Lambdas (quests), one HTTP API (quests), one EventBridge rule (quests). Lambda and HTTP API stay on the free tier. DynamoDB PAY_PER_REQUEST stays on the free tier at current volumes. No VPC, no NAT, no KMS CMK, no Cognito, no SES.
- Cloudflare side only gains one column via an add-only migration; no new Worker.
- No new third-party dependencies were added without being noted (the only new workspace dep is the internal `@gym/sigv4-time-zone-lookup` factor-out; it has zero third-party transitive deps).
