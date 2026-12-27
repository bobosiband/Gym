import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';

import { BudgetStack } from '../../infra/budget/lib/BudgetStack.js';

/**
 * CloudFormation snapshot tests for the budget stack. Guards against
 * silent drift in thresholds, notification counts, and subscriber
 * configuration: all of these are invisible in the UI until the
 * budget actually triggers.
 *
 * Uses {@link App.synth} directly (rather than aws-cdk-lib/assertions)
 * so vitest's module loader does not need to resolve the assertions
 * package's internal `./core` require stack.
 */

interface CfnTemplate {
  readonly Resources: Record<
    string,
    { readonly Type: string; readonly Properties: Record<string, unknown> }
  >;
}

interface NotificationEntry {
  readonly Notification: {
    readonly NotificationType: string;
    readonly Threshold: number;
    readonly ComparisonOperator: string;
    readonly ThresholdType: string;
  };
  readonly Subscribers: ReadonlyArray<{
    readonly SubscriptionType: string;
    readonly Address: string;
  }>;
}

function synthTemplate(email: string, monthlyLimitAmount?: number): CfnTemplate {
  const app = new App({ outdir: '/tmp/gym-budget-cdk-out' });
  new BudgetStack(app, 'TestBudgetStack', {
    env: { account: '000000000000', region: 'us-east-1' },
    email,
    ...(monthlyLimitAmount !== undefined ? { monthlyLimitAmount } : {}),
  });
  const assembly = app.synth();
  const artifact = assembly.getStackByName('TestBudgetStack');
  return artifact.template as CfnTemplate;
}

function resourcesOfType(template: CfnTemplate, type: string): Array<Record<string, unknown>> {
  return Object.values(template.Resources)
    .filter((r) => r.Type === type)
    .map((r) => r.Properties);
}

describe('BudgetStack', () => {
  it('creates exactly one budget', () => {
    const template = synthTemplate('owner@example.com');
    expect(resourcesOfType(template, 'AWS::Budgets::Budget')).toHaveLength(1);
  });

  it('creates a monthly cost budget with the default 5 USD limit', () => {
    const template = synthTemplate('owner@example.com');
    const [budget] = resourcesOfType(template, 'AWS::Budgets::Budget');
    const b = budget!['Budget'] as {
      BudgetName: string;
      BudgetType: string;
      TimeUnit: string;
      BudgetLimit: { Amount: number; Unit: string };
    };
    expect(b.BudgetName).toBe('GymMonthlyAccountBudget');
    expect(b.BudgetType).toBe('COST');
    expect(b.TimeUnit).toBe('MONTHLY');
    expect(b.BudgetLimit.Amount).toBe(5);
    expect(b.BudgetLimit.Unit).toBe('USD');
  });

  it('honours a custom monthlyLimitAmount', () => {
    const template = synthTemplate('owner@example.com', 10);
    const [budget] = resourcesOfType(template, 'AWS::Budgets::Budget');
    const limit = (budget!['Budget'] as { BudgetLimit: { Amount: number; Unit: string } })
      .BudgetLimit;
    expect(limit.Amount).toBe(10);
    expect(limit.Unit).toBe('USD');
  });

  it('subscribes four notifications: 50/80/100 actual plus 100 forecast', () => {
    const template = synthTemplate('owner@example.com');
    const [budget] = resourcesOfType(template, 'AWS::Budgets::Budget');
    const notifications = budget![
      'NotificationsWithSubscribers'
    ] as ReadonlyArray<NotificationEntry>;
    expect(notifications).toHaveLength(4);
    const summary = notifications.map(
      (n) => `${n.Notification.NotificationType}@${n.Notification.Threshold}`
    );
    expect(summary).toContain('ACTUAL@50');
    expect(summary).toContain('ACTUAL@80');
    expect(summary).toContain('ACTUAL@100');
    expect(summary).toContain('FORECASTED@100');
    for (const n of notifications) {
      expect(n.Notification.ComparisonOperator).toBe('GREATER_THAN');
      expect(n.Notification.ThresholdType).toBe('PERCENTAGE');
      expect(n.Subscribers).toHaveLength(1);
      expect(n.Subscribers[0]!.SubscriptionType).toBe('EMAIL');
      expect(n.Subscribers[0]!.Address).toBe('owner@example.com');
    }
  });

  it('does not create an SNS topic (alerts-only, no fan-out)', () => {
    const template = synthTemplate('owner@example.com');
    expect(resourcesOfType(template, 'AWS::SNS::Topic')).toHaveLength(0);
  });

  it('does not create a budget action (no kill switch)', () => {
    const template = synthTemplate('owner@example.com');
    expect(resourcesOfType(template, 'AWS::Budgets::BudgetsAction')).toHaveLength(0);
  });
});
