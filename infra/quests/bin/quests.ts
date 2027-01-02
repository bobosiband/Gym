#!/usr/bin/env node
/**
 * CDK app entry for the quests service.
 */
import { App } from 'aws-cdk-lib';

import { QuestsStack } from '../lib/QuestsStack.js';

const app = new App();

const account = process.env['CDK_DEFAULT_ACCOUNT'];
const region = process.env['CDK_DEFAULT_REGION'] ?? process.env['AWS_REGION'];
if (account === undefined || region === undefined) {
  throw new Error(
    'CDK requires CDK_DEFAULT_ACCOUNT and CDK_DEFAULT_REGION (or AWS_REGION) in the environment'
  );
}

new QuestsStack(app, 'GymQuestsStack', {
  env: { account, region },
});
