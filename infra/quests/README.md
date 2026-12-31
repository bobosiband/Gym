# infra/quests

CDK app for the Gym quests service.

One stack: `QuestsStack`. Resources:

- One DynamoDB table (`QuestsTable`), PAY_PER_REQUEST, deletion
  protection on, removal policy RETAIN, TTL on `expiresAt`.
- Five Lambda functions, Node 20, no VPC:
  - `health`
  - `getLines`
  - `getMe`
  - `putPosition`
  - `workoutLoggedConsumer`
- One HTTP API (API Gateway v2) in front of the first four.
- One EventBridge rule routing `workout.logged.v1` to the consumer
  Lambda.
- SSM parameters under `/gym/<env>/quests/*` for the auth JWKS URL
  and the progress internal API id / url.

### IAM scoping

Each Lambda gets only the permissions it needs. In particular only
the `workoutLoggedConsumer` Lambda has
`execute-api:Invoke` on the progress internal route
(`/internal/progress/today/{userId}`); the API-facing Lambdas have
no cross-service permissions.

### Costs

Stays on the AWS free tier the same way the other services in this
repo do: DynamoDB on-demand (25 GB and 25 WCU/RCU per month free),
Lambda free tier, HTTP API free tier, EventBridge rules (no
destination bus is paid). Deletion protection and `RETAIN` prevent
the table from being replaced on an accidental rename.

## Commands

From this directory:

```
pnpm run synth   # cdk synth
pnpm run diff    # cdk diff (run before every deploy)
pnpm run deploy  # cdk deploy --require-approval never
```

Environment the CDK needs:

- `CDK_DEFAULT_ACCOUNT` or an AWS profile with permission.
- `CDK_DEFAULT_REGION` (ap-southeast-2 in this project).
- `APP_ORIGINS`: comma-separated CORS origins, or `*` while the
  frontend is being brought up.
- `SSM_PARAM_PREFIX` (optional): defaults to `/gym/dev/quests/`.

## Before deploy

Always run `pnpm run diff` first. If the diff would replace or
delete the DynamoDB table, do not deploy; investigate the cause
first (likely a logical id or table name change).
