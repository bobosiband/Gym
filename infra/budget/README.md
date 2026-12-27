# infra/budget

AWS CDK app that creates one account-wide monthly cost budget with email
notifications. Nothing else. No SNS topic, no budget action, no kill
switch.

- **Status.** Stage 2, implemented.
- **Tool.** AWS CDK v2 (TypeScript).
- **Account.** AWS free tier. The budget itself is free (AWS Budgets
  is free for up to two budgets per account; this stack uses one).

## What it creates

- One `AWS::Budgets::Budget` named `GymMonthlyAccountBudget`. Monthly
  cost budget, default limit `5 USD` (named option `monthlyLimitAmount`
  in `BudgetStackProps`).
- Four email notifications against that budget: actual spend over 50,
  80 and 100 percent of the limit, plus forecast spend over 100
  percent of the limit.

## Deploy

```
export BUDGET_ALERT_EMAIL="you@example.com"
pnpm --filter @gym/infra-budget install
pnpm --filter @gym/infra-budget synth
pnpm --filter @gym/infra-budget diff
pnpm --filter @gym/infra-budget deploy
```

The deploy owner is read from `BUDGET_ALERT_EMAIL`. The value is
validated at synth time by `BudgetEmail.resolve` in `lib/BudgetEmail.ts`:
synth fails fast when the value is missing, empty, or not in
`local@host.tld` shape, so a typo never becomes a silent "no one gets
the alert" deploy.

## Limitations

AWS Budgets alerts can arrive hours after the spending happens. This
stack **warns** you that something is wrong; it does not cap the bill.
For a hard cap you would need a budget action (for example to remove
IAM permissions) or a Lambda that stops/deletes resources, both of
which the owner has intentionally not authorised yet.

## Where else to look

- `tests/infra-budget/BudgetEmail.test.ts` pins the validator.
- `tests/infra-budget/BudgetStack.test.ts` pins the synthesised
  CloudFormation template (count and shape of notifications).
