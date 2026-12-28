#!/usr/bin/env node
/**
 * CDK app entry for the reminders service. Reads the account/region
 * from standard environment variables.
 */
import { App } from 'aws-cdk-lib';

import { RemindersStack } from '../lib/RemindersStack.js';

const app = new App();

const account = process.env['CDK_DEFAULT_ACCOUNT'];
const region = process.env['CDK_DEFAULT_REGION'] ?? process.env['AWS_REGION'];
if (account === undefined || region === undefined) {
  throw new Error(
    'CDK requires CDK_DEFAULT_ACCOUNT and CDK_DEFAULT_REGION (or AWS_REGION) in the environment'
  );
}

new RemindersStack(app, 'GymRemindersStack', {
  env: { account, region },
});
