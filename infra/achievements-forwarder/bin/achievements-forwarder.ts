#!/usr/bin/env node
/**
 * CDK app entry for the achievements event forwarder.
 *
 * Reads `ACHIEVEMENTS_EVENTS_URL` from the environment and validates
 * it at synth time via {@link AchievementsEventsUrl.resolve}. Reads
 * the AWS account and region from the standard CDK env vars.
 *
 * The forwarder does not read the actual INTERNAL_EVENTS_KEY at
 * synth time; the Lambda fetches it from SSM Parameter Store at
 * cold-start, so the plaintext never touches CloudFormation.
 */
import { App } from 'aws-cdk-lib';

import { AchievementsEventsUrl } from '../lib/AchievementsEventsUrl.js';
import { AchievementsForwarderStack } from '../lib/AchievementsForwarderStack.js';

const app = new App();

const account = process.env['CDK_DEFAULT_ACCOUNT'];
const region = process.env['CDK_DEFAULT_REGION'] ?? process.env['AWS_REGION'];
if (account === undefined || region === undefined) {
  throw new Error(
    'CDK requires CDK_DEFAULT_ACCOUNT and CDK_DEFAULT_REGION (or AWS_REGION) in the environment'
  );
}

const achievementsEventsUrl = AchievementsEventsUrl.resolve(process.env['ACHIEVEMENTS_EVENTS_URL']);

new AchievementsForwarderStack(app, 'GymAchievementsForwarderStack', {
  env: { account, region },
  achievementsEventsUrl,
});
