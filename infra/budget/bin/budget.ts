#!/usr/bin/env node
/**
 * CDK app entry for the account-wide cost budget.
 *
 * Reads `BUDGET_ALERT_EMAIL` from the environment (validated by
 * {@link BudgetEmail.resolve}). Reads the AWS account and region from
 * standard environment variables (`CDK_DEFAULT_ACCOUNT`,
 * `CDK_DEFAULT_REGION`), which CDK populates from the local AWS
 * credentials. No account id or region is hardcoded here.
 *
 * AWS Budgets is a global service, so the stack is synthesised into
 * `us-east-1` regardless of the CLI's region preference. CDK still
 * requires a region to be set; for budgets this just picks the
 * CloudFormation home.
 */

import { App } from 'aws-cdk-lib';

import { BudgetEmail } from '../lib/BudgetEmail.js';
import { BudgetStack } from '../lib/BudgetStack.js';

const app = new App();

const account = process.env['CDK_DEFAULT_ACCOUNT'];
const region = process.env['CDK_DEFAULT_REGION'] ?? process.env['AWS_REGION'];
if (account === undefined || region === undefined) {
  throw new Error(
    'CDK requires CDK_DEFAULT_ACCOUNT and CDK_DEFAULT_REGION (or AWS_REGION) in the environment'
  );
}

const email = BudgetEmail.resolve(process.env['BUDGET_ALERT_EMAIL']);

new BudgetStack(app, 'GymBudgetStack', {
  env: { account, region },
  email,
});
