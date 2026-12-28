# infra/reminders

AWS CDK app for `services/reminders`.

- **Status.** Stage 4, implemented.
- **Tool.** AWS CDK v2 (TypeScript).
- **Account.** AWS free tier.

## What it creates

- `GymRemindersStack`:
  - `RemindersTable` (DynamoDB, PAY_PER_REQUEST, TTL on `expiresAt`). Partition key `pk`, sort key `sk`. One sparse GSI `byDueBucket` (pk=constant `DUE`, sk=`nextDueAtMs`) so the scheduler can `Query` due users rather than scanning.
  - Six Node.js 20 Lambdas (ARM64/x86_64 x86 for consistency with progress):
    - `gym-reminders-healthLambda`
    - `gym-reminders-getSettingsLambda`
    - `gym-reminders-putSettingsLambda`
    - `gym-reminders-unsubscribeLambda`
    - `gym-reminders-countdownLambda`
    - `gym-reminders-schedulerLambda` (timeout 300s, 1024 MiB)
  - `RemindersHttpApi` (HTTP API v2) with the five public routes plus `OPTIONS` preflights.
  - `SchedulerRule` (EventBridge rule, `rate(15 minutes)`), target is the scheduler Lambda.
  - Narrow IAM:
    - Every handler Lambda reads only `gym/reminders/*` and `gym/auth/public/*`.
    - `putSettings`, `unsubscribe` and `scheduler` additionally read `gym/auth/smtp/*`.
    - `scheduler` has `execute-api:Invoke` on the progress API's `/internal/progress/today/*` route only.
  - Log groups with 14-day retention for every Lambda.
  - `ApiUrl` and `ApiId` CloudFormation outputs, plus SSM `${prefix}public/api-url` publication so sibling services can wire into it.

## Prerequisites

Owner must run these once, out of band:

1. `pnpm --filter @gym/infra-reminders install`.
2. Seed SSM parameters:
   - `/gym/reminders/internal/signing-key` (SecureString, >= 32 chars). Owner creates one fresh random value (never shared, never rotated once live without flushing stale tokens).
   - `/gym/reminders/app/origins`: comma-separated origins or `*`.
   - `/gym/reminders/public/open-app-url`: the production Vercel URL.
3. `REMINDERS_FROM_EMAIL=<from-address>` is set in the deploy environment (validated at synth time by `FromEmail.resolve`).
4. `GymProgressStack` and `GymAuthStack` are already deployed (their SSM outputs are read by the synth).
5. CDK has already been bootstrapped in the target account.

## Deploy

```
export APP_ORIGINS='*'
export REMINDERS_FROM_EMAIL='noreply@example.com'
pnpm --filter @gym/infra-reminders synth
pnpm --filter @gym/infra-reminders diff
pnpm --filter @gym/infra-reminders deploy
```

Always run `cdk diff` first. If the diff proposes to replace or delete the `RemindersTable`, stop and report.

## Test send

Invoke a Lambda directly rather than hitting a public test route:

```
aws lambda invoke \
  --region ap-southeast-2 \
  --function-name <SchedulerLambda name> \
  --payload '{}' /tmp/out.json
```

The scheduler walks the real GSI; if no user is due nothing will send. For a single-recipient smoke test, seed one `STATE` row for the test user with `nextDueAtMs` in the past, then invoke.
