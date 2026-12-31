import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';

import { AchievementsForwarderStack } from '../../infra/achievements-forwarder/lib/AchievementsForwarderStack.js';

interface CfnTemplate {
  readonly Resources: Record<
    string,
    { readonly Type: string; readonly Properties: Record<string, unknown> }
  >;
}

function synthTemplate(url: string): CfnTemplate {
  const app = new App({ outdir: '/tmp/gym-forwarder-cdk-out' });
  new AchievementsForwarderStack(app, 'TestStack', {
    env: { account: '000000000000', region: 'us-east-1' },
    achievementsEventsUrl: url,
  });
  const assembly = app.synth();
  return assembly.getStackByName('TestStack').template as CfnTemplate;
}

function resourcesOfType(template: CfnTemplate, type: string): Array<Record<string, unknown>> {
  return Object.values(template.Resources)
    .filter((r) => r.Type === type)
    .map((r) => r.Properties);
}

describe('AchievementsForwarderStack', () => {
  it('creates exactly one Lambda function', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    expect(resourcesOfType(template, 'AWS::Lambda::Function')).toHaveLength(1);
  });

  it('sets ACHIEVEMENTS_EVENTS_URL and the SSM parameter name on the Lambda', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    const [fn] = resourcesOfType(template, 'AWS::Lambda::Function');
    const env = fn!['Environment'] as { Variables: Record<string, string> };
    expect(env.Variables.ACHIEVEMENTS_EVENTS_URL).toBe('https://gym.workers.dev/events');
    expect(env.Variables.INTERNAL_EVENTS_KEY_SSM_PARAM).toBe(
      '/gym/achievements/internal-events-key'
    );
  });

  it('creates one EventBridge rule filtering on every supported detail-type', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    const [rule] = resourcesOfType(template, 'AWS::Events::Rule');
    expect(rule).toBeDefined();
    const pattern = rule!['EventPattern'] as { 'detail-type': ReadonlyArray<string> };
    expect(pattern['detail-type']).toEqual([
      'workout.logged.v1',
      'progress.level_up.v1',
      'quest.stage_completed.v1',
    ]);
  });

  it('wires the Lambda as the rule target and sets retry attempts', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    const [rule] = resourcesOfType(template, 'AWS::Events::Rule');
    const targets = rule!['Targets'] as ReadonlyArray<{
      RetryPolicy?: { MaximumRetryAttempts?: number };
    }>;
    expect(targets).toHaveLength(1);
    expect(targets[0]!.RetryPolicy?.MaximumRetryAttempts).toBe(2);
  });

  it('grants the Lambda role ssm:GetParameter on the single SecureString', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    const policies = resourcesOfType(template, 'AWS::IAM::Policy');
    const allActions = policies.flatMap((p) => {
      const doc = p['PolicyDocument'] as { Statement: ReadonlyArray<{ Action: unknown }> };
      return doc.Statement.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action]));
    });
    expect(allActions).toContain('ssm:GetParameter');
    expect(allActions).not.toContain('ssm:GetParameters');
    expect(allActions).not.toContain('ssm:PutParameter');
    expect(allActions).not.toContain('dynamodb:*');
  });

  it('attaches a CloudWatch log group with 14 day retention', () => {
    const template = synthTemplate('https://gym.workers.dev/events');
    const [logGroup] = resourcesOfType(template, 'AWS::Logs::LogGroup');
    expect(logGroup).toBeDefined();
    expect(logGroup!['LogGroupName']).toBe('/aws/lambda/gym-achievements-forwarder');
    expect(logGroup!['RetentionInDays']).toBe(14);
  });
});
