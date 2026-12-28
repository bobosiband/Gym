import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import {
  CorsHttpMethod,
  HttpApi,
  HttpMethod,
  type CfnStage,
  type HttpStage,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import {
  AttributeType,
  BillingMode,
  ProjectionType,
  Table,
  TableClass,
  type Attribute,
} from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime, type IFunction } from 'aws-cdk-lib/aws-lambda';
import {
  NodejsFunction,
  OutputFormat,
  type NodejsFunctionProps,
} from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

import { FromEmail } from './FromEmail.js';

/**
 * CDK stack for the reminders service.
 *
 * Mirrors the shape of `infra/progress`: an HTTP API with the four
 * public reminder routes plus a scheduler Lambda invoked every 15
 * minutes by EventBridge. One DynamoDB table carries user settings
 * (`STATE` rows), slot claims (`CLAIM#...` rows) and the daily cap
 * counter (`CAP#<date>`). The settings row is projected into a
 * sparse GSI so the scheduler can `Query` by the `nextDueAtMs`
 * attribute instead of scanning the table.
 */
export class RemindersStack extends Stack {
  private static readonly SSM_PARAM_PREFIX = '/gym/reminders/';
  private static readonly PROGRESS_SSM_API_ID = '/gym/progress/internal/api-id';
  private static readonly PROGRESS_SSM_API_URL = '/gym/progress/public/api-url';
  private static readonly DAILY_EMAIL_CAP = 200;

  public constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const fromEmail = FromEmail.resolve();
    const table = this.buildTable();
    const api = this.buildHttpApi(this.resolveAppOrigins());

    const progressApiId = StringParameter.valueForStringParameter(
      this,
      RemindersStack.PROGRESS_SSM_API_ID
    );
    const progressApiUrl = StringParameter.valueForStringParameter(
      this,
      RemindersStack.PROGRESS_SSM_API_URL
    );
    const apiUrl = api.apiEndpoint;

    const commonEnv: Record<string, string> = {
      REMINDERS_TABLE_NAME: table.tableName,
      PROGRESS_INTERNAL_API_URL: progressApiUrl,
      UNSUBSCRIBE_BASE_URL: apiUrl,
      COUNTDOWN_BASE_URL: apiUrl,
      SSM_PARAM_PREFIX: RemindersStack.SSM_PARAM_PREFIX,
      FROM_EMAIL: fromEmail.value,
      DAILY_EMAIL_CAP: RemindersStack.DAILY_EMAIL_CAP.toString(),
    };

    const serviceRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../services/reminders'
    );

    const health = this.buildLambda('HealthLambda', 'healthLambda', {}, serviceRoot);
    const getSettings = this.buildLambda(
      'GetSettingsLambda',
      'getSettingsLambda',
      commonEnv,
      serviceRoot
    );
    const putSettings = this.buildLambda(
      'PutSettingsLambda',
      'putSettingsLambda',
      commonEnv,
      serviceRoot
    );
    const unsubscribe = this.buildLambda(
      'UnsubscribeLambda',
      'unsubscribeLambda',
      commonEnv,
      serviceRoot
    );
    const countdown = this.buildLambda(
      'CountdownLambda',
      'countdownLambda',
      commonEnv,
      serviceRoot
    );
    const scheduler = this.buildLambda(
      'SchedulerLambda',
      'schedulerLambda',
      commonEnv,
      serviceRoot,
      { timeout: Duration.seconds(300), memorySize: 1024 }
    );

    const dynamoReaders: readonly IFunction[] = [getSettings, putSettings, unsubscribe, scheduler];
    for (const fn of dynamoReaders) {
      table.grantReadWriteData(fn);
    }

    const ssmReaders: readonly IFunction[] = [
      getSettings,
      putSettings,
      unsubscribe,
      countdown,
      scheduler,
    ];
    for (const fn of ssmReaders) {
      this.grantSsmReadAccess(fn, 'gym/reminders/*');
      this.grantSsmReadAccess(fn, 'gym/auth/public/*');
    }
    // The runtime factory loads every parameter in one SSM
    // GetParameters call, so each Lambda needs read access to the
    // smtp/* params even if it never calls the mailer. Access is
    // read-only; the smtp secrets themselves are never serialised
    // out of the Lambda.
    for (const fn of ssmReaders) {
      this.grantSsmReadAccess(fn, 'gym/auth/smtp/*');
    }

    const progressInvokeArn = Stack.of(this).formatArn({
      service: 'execute-api',
      resource: progressApiId,
      resourceName: '*/GET/internal/progress/today/*',
    });
    scheduler.addToRolePolicy(
      new PolicyStatement({
        actions: ['execute-api:Invoke'],
        resources: [progressInvokeArn],
      })
    );

    const integration = (fn: IFunction, name: string): HttpLambdaIntegration =>
      new HttpLambdaIntegration(`${name}Integration`, fn);

    api.addRoutes({
      path: '/health',
      methods: [HttpMethod.GET],
      integration: integration(health, 'Health'),
    });
    api.addRoutes({
      path: '/reminders/settings',
      methods: [HttpMethod.GET, HttpMethod.OPTIONS],
      integration: integration(getSettings, 'GetSettings'),
    });
    api.addRoutes({
      path: '/reminders/settings',
      methods: [HttpMethod.PUT],
      integration: integration(putSettings, 'PutSettings'),
    });
    api.addRoutes({
      path: '/reminders/unsubscribe',
      methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.OPTIONS],
      integration: integration(unsubscribe, 'Unsubscribe'),
    });
    api.addRoutes({
      path: '/reminders/countdown/{token}',
      methods: [HttpMethod.GET],
      integration: integration(countdown, 'Countdown'),
    });

    this.applyStageThrottling(api.defaultStage as HttpStage);

    new Rule(this, 'SchedulerRule', {
      schedule: Schedule.rate(Duration.minutes(15)),
      targets: [new LambdaFunction(scheduler, { retryAttempts: 0 })],
    });

    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'ApiId', { value: api.apiId });
    new CfnOutput(this, 'TableName', { value: table.tableName });

    new StringParameter(this, 'ApiUrlParam', {
      parameterName: `${RemindersStack.SSM_PARAM_PREFIX}public/api-url`,
      stringValue: api.apiEndpoint,
    });
    void Fn.ref;
  }

  private buildTable(): Table {
    const table = new Table(this, 'RemindersTable', {
      partitionKey: this.stringKey('pk'),
      sortKey: this.stringKey('sk'),
      billingMode: BillingMode.PAY_PER_REQUEST,
      tableClass: TableClass.STANDARD,
      pointInTimeRecovery: false,
      removalPolicy: RemovalPolicy.RETAIN,
      timeToLiveAttribute: 'expiresAt',
    });
    table.addGlobalSecondaryIndex({
      indexName: 'byDueBucket',
      partitionKey: { name: 'gsi1pk', type: AttributeType.STRING },
      sortKey: { name: 'gsi1sk', type: AttributeType.NUMBER },
      projectionType: ProjectionType.INCLUDE,
      nonKeyAttributes: ['userId'],
    });
    return table;
  }

  private buildHttpApi(appOrigins: string): HttpApi {
    const list = appOrigins
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    return new HttpApi(this, 'RemindersHttpApi', {
      apiName: 'gym-reminders',
      corsPreflight: {
        allowOrigins: list,
        allowMethods: [
          CorsHttpMethod.GET,
          CorsHttpMethod.PUT,
          CorsHttpMethod.POST,
          CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['content-type', 'authorization', 'x-time-zone'],
        maxAge: Duration.minutes(10),
      },
    });
  }

  private applyStageThrottling(stage: HttpStage): void {
    const cfnStage = stage.node.defaultChild as CfnStage;
    cfnStage.addPropertyOverride('DefaultRouteSettings', {
      ThrottlingRateLimit: 20,
      ThrottlingBurstLimit: 40,
    });
  }

  private buildLambda(
    constructId: string,
    moduleName: string,
    environment: Record<string, string>,
    serviceRoot: string,
    overrides: { timeout?: Duration; memorySize?: number } = {}
  ): IFunction {
    const entry = path.join(serviceRoot, 'src', 'lambdas', `${moduleName}.ts`);
    const logGroup = new LogGroup(this, `${constructId}LogGroup`, {
      logGroupName: `/aws/lambda/gym-reminders-${moduleName}`,
      retention: RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const props: NodejsFunctionProps = {
      entry,
      handler: 'handler',
      runtime: Runtime.NODEJS_20_X,
      architecture: Architecture.X86_64,
      memorySize: overrides.memorySize ?? 512,
      timeout: overrides.timeout ?? Duration.seconds(10),
      environment,
      logGroup,
      bundling: {
        format: OutputFormat.ESM,
        target: 'node20',
        minify: true,
        sourceMap: true,
        banner:
          "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);",
      },
    };
    return new NodejsFunction(this, constructId, props);
  }

  private grantSsmReadAccess(fn: IFunction, resourceName: string): void {
    const parameterArn = Stack.of(fn).formatArn({
      service: 'ssm',
      resource: 'parameter',
      resourceName,
    });
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:GetParameters'],
        resources: [parameterArn],
      })
    );
  }

  private resolveAppOrigins(): string {
    const raw = process.env['APP_ORIGINS'];
    if (raw === undefined || raw.length === 0) {
      throw new Error('APP_ORIGINS must be set before deploying');
    }
    const list = raw
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    if (list.length === 0) {
      throw new Error('APP_ORIGINS must contain at least one origin');
    }
    return list.join(',');
  }

  private stringKey(name: string): Attribute {
    return { name, type: AttributeType.STRING };
  }
}
