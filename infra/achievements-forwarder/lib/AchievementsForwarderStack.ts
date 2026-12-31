import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { EventBus, Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime, type IFunction } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

/**
 * Construction options for {@link AchievementsForwarderStack}.
 */
export interface AchievementsForwarderStackProps extends StackProps {
  /** Fully-qualified URL of the achievements Worker POST /events. */
  readonly achievementsEventsUrl: string;
  /**
   * Name of the shared gym events bus. Defaults to the owner-wide
   * `gym-events` name used by every other service.
   */
  readonly eventBusName?: string;
  /**
   * SSM parameter name that stores the shared `INTERNAL_EVENTS_KEY`
   * secret. Defaults to `/gym/achievements/internal-events-key`. The
   * parameter must exist (as a SecureString) before deploy; this stack
   * does not create it so the plaintext never touches CloudFormation.
   */
  readonly internalEventsKeySsmParameterName?: string;
  /** EventBridge rule retry attempts for the Lambda target. Default 2. */
  readonly retryAttempts?: number;
  /** Lambda request timeout. Default 5 seconds. */
  readonly timeout?: Duration;
}

const DEFAULT_SHARED_EVENT_BUS_NAME = 'gym-events';
const DEFAULT_INTERNAL_EVENTS_KEY_SSM_PARAM = '/gym/achievements/internal-events-key';

/**
 * CDK stack for the achievements event forwarder.
 *
 * Contents:
 *
 *  - One Node.js 20 Lambda (ARM64) with the bundled forwarder entry
 *    from `services/achievements-forwarder/src/lambdas/forwarderLambda.ts`.
 *  - One EventBridge rule on the shared `gym-events` bus matching
 *    `workout.logged.v1` and `progress.level_up.v1`, with the Lambda
 *    as target and the configured retry attempts.
 *  - IAM policy granting the Lambda `ssm:GetParameter` on the single
 *    SecureString that stores `INTERNAL_EVENTS_KEY`. No other SSM
 *    access, no DynamoDB, no EventBridge PutEvents.
 *  - CloudWatch log group with 14 day retention.
 *
 * The docs originally considered an EventBridge API Destination for
 * this job; AWS pricing lists API Destinations at 0.20 USD per million
 * invocations (see docs/events.md) so the Lambda is strictly cheaper
 * at our scale and under free tier.
 */
export class AchievementsForwarderStack extends Stack {
  public constructor(scope: Construct, id: string, props: AchievementsForwarderStackProps) {
    super(scope, id, props);

    const eventBusName = props.eventBusName ?? DEFAULT_SHARED_EVENT_BUS_NAME;
    const parameterName =
      props.internalEventsKeySsmParameterName ?? DEFAULT_INTERNAL_EVENTS_KEY_SSM_PARAM;
    const retryAttempts = props.retryAttempts ?? 2;
    const timeout = props.timeout ?? Duration.seconds(5);

    const eventBus = EventBus.fromEventBusName(this, 'SharedEventBus', eventBusName);

    const serviceRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../services/achievements-forwarder'
    );
    const entry = path.join(serviceRoot, 'src', 'lambdas', 'forwarderLambda.ts');

    const logGroup = new LogGroup(this, 'ForwarderLogGroup', {
      logGroupName: '/aws/lambda/gym-achievements-forwarder',
      retention: RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const progressApiUrl = StringParameter.valueForStringParameter(
      this,
      '/gym/progress/public/api-url'
    );
    const progressApiId = StringParameter.valueForStringParameter(
      this,
      '/gym/progress/internal/api-id'
    );
    const forwarder: IFunction = new NodejsFunction(this, 'ForwarderLambda', {
      entry,
      handler: 'handler',
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout,
      environment: {
        ACHIEVEMENTS_EVENTS_URL: props.achievementsEventsUrl,
        INTERNAL_EVENTS_KEY_SSM_PARAM: parameterName,
        PROGRESS_INTERNAL_API_URL: progressApiUrl,
      },
      logGroup,
      bundling: {
        format: OutputFormat.ESM,
        target: 'node22',
        minify: true,
        sourceMap: true,
        externalModules: ['@aws-sdk/client-ssm'],
        banner:
          "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);",
      },
    });

    const progressInvokeArn = Stack.of(forwarder).formatArn({
      service: 'execute-api',
      resource: progressApiId,
      resourceName: '*/GET/internal/progress/today/*',
    });
    forwarder.addToRolePolicy(
      new PolicyStatement({
        actions: ['execute-api:Invoke'],
        resources: [progressInvokeArn],
      })
    );

    const parameterArn = Stack.of(forwarder).formatArn({
      service: 'ssm',
      resource: 'parameter',
      // SSM parameter names in ARN format have the leading slash
      // stripped, so a parameter called `/gym/foo` becomes
      // `parameter/gym/foo` in the ARN.
      resourceName: parameterName.replace(/^\//, ''),
    });
    forwarder.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [parameterArn],
      })
    );

    new Rule(this, 'AchievementsForwarderRule', {
      ruleName: 'gym-achievements-forwarder',
      eventBus,
      eventPattern: {
        detailType: ['workout.logged.v1', 'progress.level_up.v1', 'quest.stage_completed.v1'],
      },
      targets: [new LambdaFunction(forwarder, { retryAttempts })],
    });

    new CfnOutput(this, 'ForwarderFunctionName', {
      value: forwarder.functionName,
      description: 'Lambda function that forwards events to the achievements Worker.',
    });
  }
}
