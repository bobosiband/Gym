# infra/achievements-forwarder

AWS CDK app that forwards `workout.logged.v1` and `progress.level_up.v1`
events from the shared `gym-events` EventBridge bus to the achievements
Cloudflare Worker at `POST /events`.

- **Status.** Stage 3, implemented.
- **Tool.** AWS CDK v2 (TypeScript).
- **Account.** AWS free tier. Lambda + CloudWatch Logs + EventBridge
  rule stay inside the free tier at the project's expected volume.

## Why a Lambda, not an EventBridge API Destination

The original Stage 3 brief considered using an EventBridge API
Destination to call the worker directly. Current AWS pricing lists
API Destinations at **0.20 USD per million invocations**, so at any
future scale they cost real money. A Lambda + EventBridge rule (the
same pattern `services/progress` already uses) is free at our volume
and better observable. `docs/events.md` is corrected to reflect this.

## What it creates

- One Node.js 20 Lambda (ARM64) `gym-achievements-forwarder`. Bundled
  from `services/achievements-forwarder/src/lambdas/forwarderLambda.ts`.
- One CloudWatch log group with 14 day retention.
- One IAM policy granting `ssm:GetParameter` on the single
  SecureString that stores `INTERNAL_EVENTS_KEY`. No other SSM access.
- One EventBridge rule `gym-achievements-forwarder` on the shared
  `gym-events` bus with the detail-type filter
  `['workout.logged.v1', 'progress.level_up.v1']` and the Lambda as
  target. Default two retry attempts.

## Prerequisites

1. The achievements Worker is already deployed and exposes
   `POST /events`.
2. The shared SSM SecureString parameter
   `/gym/achievements/internal-events-key` exists. Create it manually
   (never commit the value):

   ```
   aws ssm put-parameter \
     --name /gym/achievements/internal-events-key \
     --value "<same INTERNAL_EVENTS_KEY the Worker uses>" \
     --type SecureString
   ```

## Deploy

```
export ACHIEVEMENTS_EVENTS_URL="https://<your-subdomain>.workers.dev/events"
pnpm --filter @gym/infra-achievements-forwarder install
pnpm --filter @gym/infra-achievements-forwarder synth
pnpm --filter @gym/infra-achievements-forwarder diff
pnpm --filter @gym/infra-achievements-forwarder deploy
```

`ACHIEVEMENTS_EVENTS_URL` is validated at synth time by
`AchievementsEventsUrl.resolve`: synth fails fast on a missing,
non-https, or non-`/events` URL.

## Verification

After deploy, send a test event to the shared bus:

```
aws events put-events --entries '[
  {
    "Source": "gym-achievements-forwarder-test",
    "DetailType": "workout.logged.v1",
    "EventBusName": "gym-events",
    "Detail": "{\"eventId\":\"<uuid>\",\"userId\":\"test-user\",\"workoutId\":\"<uuid>\",\"loggedAt\":\"2026-12-27T00:00:00Z\",\"exerciseId\":\"pushups\",\"kind\":\"pushup\",\"reps\":1}"
  }
]'
```

Then watch `/aws/lambda/gym-achievements-forwarder` log group for the
delivery. The achievements database should contain the `first-workout`
badge for `test-user`. Re-sending the same event should NOT add a
second badge (the Worker dedupes by `eventId`).

Remove only the test user's rows after the smoke test.
