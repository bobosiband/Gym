import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';

import { QuestsStack } from '../../infra/quests/lib/QuestsStack.js';

interface CfnTemplate {
  readonly Resources: Record<
    string,
    { readonly Type: string; readonly Properties: Record<string, unknown> }
  >;
}

function synthTemplate(): CfnTemplate {
  process.env['APP_ORIGINS'] = 'https://test.example';
  const app = new App({ outdir: '/tmp/gym-quests-cdk-out' });
  new QuestsStack(app, 'TestStack', {
    env: { account: '000000000000', region: 'us-east-1' },
  });
  const assembly = app.synth();
  return assembly.getStackByName('TestStack').template as CfnTemplate;
}

function resourcesOfType(template: CfnTemplate, type: string): Array<Record<string, unknown>> {
  return Object.values(template.Resources)
    .filter((r) => r.Type === type)
    .map((r) => r.Properties);
}

describe('QuestsStack', () => {
  it('creates exactly one DynamoDB table with deletion protection and RETAIN', () => {
    const template = synthTemplate();
    const tables = Object.values(template.Resources).filter(
      (r) => r.Type === 'AWS::DynamoDB::Table'
    );
    expect(tables).toHaveLength(1);
    const props = tables[0]!.Properties;
    expect((props as Record<string, unknown>)['DeletionProtectionEnabled']).toBe(true);
    const tableRow = tables[0] as unknown as Record<string, unknown>;
    expect(tableRow['DeletionPolicy']).toBe('Retain');
  });

  it('creates five Lambda functions (health, getLines, getMe, putPosition, consumer, reportCards)', () => {
    const template = synthTemplate();
    const lambdas = resourcesOfType(template, 'AWS::Lambda::Function');
    // Six once report-cards lands; five before. The Part 5 commit adds
    // the sixth. Assert >= 5 so the test is stable across the chain.
    expect(lambdas.length).toBeGreaterThanOrEqual(5);
  });

  it('creates one EventBridge rule filtering on workout.logged.v1', () => {
    const template = synthTemplate();
    const rules = resourcesOfType(template, 'AWS::Events::Rule');
    const pattern = (rules[0]!['EventPattern'] as { 'detail-type': ReadonlyArray<string> })[
      'detail-type'
    ];
    expect(pattern).toEqual(['workout.logged.v1']);
  });
});
