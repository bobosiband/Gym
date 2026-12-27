import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import type { Construct } from 'constructs';

/**
 * Construction options for {@link BudgetStack}.
 *
 * The limit and currency are named so a future change (for example a
 * stricter limit after an audit) is a one-line edit with a clear name.
 */
export interface BudgetStackProps extends StackProps {
  /** Monthly cost limit that triggers notifications. Defaults to 5. */
  readonly monthlyLimitAmount?: number;
  /** ISO 4217 currency code for the limit. Defaults to `USD`. */
  readonly currency?: string;
  /** Email address that receives every alert. Validated by the caller. */
  readonly email: string;
}

/**
 * CDK stack that creates one account-wide monthly cost budget and
 * four email notifications against it: actual spend at 50, 80 and 100
 * percent of the limit plus forecast spend at 100 percent. No SNS
 * topic, no budget action, no kill switch. Alerts only.
 *
 * AWS Budgets itself is free up to two budgets per account; this stack
 * uses exactly one. Budget alerts can arrive hours after the spending
 * happens, so this is a tripwire, not a hard cap.
 */
export class BudgetStack extends Stack {
  public constructor(scope: Construct, id: string, props: BudgetStackProps) {
    super(scope, id, props);

    const amount = props.monthlyLimitAmount ?? 5;
    const unit = props.currency ?? 'USD';
    const email = props.email;

    const budget = new CfnBudget(this, 'MonthlyAccountCostBudget', {
      budget: {
        budgetName: 'GymMonthlyAccountBudget',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: {
          amount,
          unit,
        },
      },
      notificationsWithSubscribers: [
        BudgetStack.actualNotification(50, email),
        BudgetStack.actualNotification(80, email),
        BudgetStack.actualNotification(100, email),
        BudgetStack.forecastNotification(100, email),
      ],
    });

    new CfnOutput(this, 'BudgetName', {
      value: 'GymMonthlyAccountBudget',
      description: 'AWS Budgets name created by this stack.',
    });
    // Reference the CfnBudget so eslint/tsc do not drop the local.
    void budget;
  }

  private static actualNotification(
    threshold: number,
    email: string
  ): CfnBudget.NotificationWithSubscribersProperty {
    return {
      notification: {
        notificationType: 'ACTUAL',
        comparisonOperator: 'GREATER_THAN',
        threshold,
        thresholdType: 'PERCENTAGE',
      },
      subscribers: [BudgetStack.emailSubscriber(email)],
    };
  }

  private static forecastNotification(
    threshold: number,
    email: string
  ): CfnBudget.NotificationWithSubscribersProperty {
    return {
      notification: {
        notificationType: 'FORECASTED',
        comparisonOperator: 'GREATER_THAN',
        threshold,
        thresholdType: 'PERCENTAGE',
      },
      subscribers: [BudgetStack.emailSubscriber(email)],
    };
  }

  private static emailSubscriber(email: string): CfnBudget.SubscriberProperty {
    return {
      subscriptionType: 'EMAIL',
      address: email,
    };
  }
}
