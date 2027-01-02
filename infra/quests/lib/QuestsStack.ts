import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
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
  Table,
  TableClass,
  type Attribute,
} from 'aws-cdk-lib/aws-dynamodb';
import { EventBus, Rule } from 'aws-cdk-lib/aws-events';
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

/**
 * CDK stack for the quests service. Mirrors the shape of
 * `infra/progress` and `infra/reminders`: one HTTP API, one
 * DynamoDB table, one EventBridge rule, SSM-backed config, 14-day
 * log retention, RETAIN on the table.
 */
export class QuestsStack extends Stack {
  private static readonly SSM_PARAM_PREFIX = '/gym/quests/';
  private static readonly SHARED_EVENT_BUS_NAME = 'gym-events';
  private static readonly PROGRESS_SSM_API_ID = '/gym/progress/internal/api-id';
  private static readonly PROGRESS_SSM_API_URL = '/gym/progress/public/api-url';

  public constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const table = this.buildTable();
    const eventBus = EventBus.fromEventBusName(
      this,
      'SharedEventBus',
      QuestsStack.SHARED_EVENT_BUS_NAME
    );

    const progressApiId = StringParameter.valueForStringParameter(
      this,
      QuestsStack.PROGRESS_SSM_API_ID
    );
    const progressApiUrl = StringParameter.valueForStringParameter(
      this,
      QuestsStack.PROGRESS_SSM_API_URL
    );

    const commonEnv: Record<string, string> = {
      QUESTS_TABLE_NAME: table.tableName,
      PROGRESS_INTERNAL_API_URL: progressApiUrl,
      EVENT_BUS_NAME: eventBus.eventBusName,
      SSM_PARAM_PREFIX: QuestsStack.SSM_PARAM_PREFIX,
    };

    const serviceRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../services/quests'
    );

    const health = this.buildLambda('HealthLambda', 'healthLambda', {}, serviceRoot);
    const getLines = this.buildLambda('GetLinesLambda', 'getLinesLambda', commonEnv, serviceRoot);
    const getMe = this.buildLambda('GetMeLambda', 'getMeLambda', commonEnv, serviceRoot);
    const putPosition = this.buildLambda(
      'PutPositionLambda',
      'putPositionLambda',
      commonEnv,
      serviceRoot
    );
    const getReportCards = this.buildLambda(
      'GetReportCardsLambda',
      'getReportCardsLambda',
      commonEnv,
      serviceRoot
    );
    const workoutConsumer = this.buildLambda(
      'WorkoutLoggedConsumerLambda',
      'workoutLoggedConsumerLambda',
      commonEnv,
      serviceRoot
    );

    const dynamoFns: readonly IFunction[] = [
      getLines,
      getMe,
      putPosition,
      getReportCards,
      workoutConsumer,
    ];
    for (const fn of dynamoFns) {
      table.grantReadWriteData(fn);
    }

    const ssmReaders: readonly IFunction[] = [
      getLines,
      getMe,
      putPosition,
      getReportCards,
      workoutConsumer,
    ];
    for (const fn of ssmReaders) {
      this.grantSsmReadAccess(fn, 'gym/quests/*');
      this.grantSsmReadAccess(fn, 'gym/auth/public/*');
    }

    eventBus.grantPutEventsTo(workoutConsumer);

    // Only the workout consumer calls the progress internal route.
    const progressInvokeArn = Stack.of(workoutConsumer).formatArn({
      service: 'execute-api',
      resource: progressApiId,
      resourceName: '*/GET/internal/progress/today/*',
    });
    workoutConsumer.addToRolePolicy(
      new PolicyStatement({
        actions: ['execute-api:Invoke'],
        resources: [progressInvokeArn],
      })
    );

    new Rule(this, 'WorkoutLoggedRule', {
      eventBus,
      eventPattern: {
        detailType: ['workout.logged.v1'],
      },
      targets: [new LambdaFunction(workoutConsumer, { retryAttempts: 2 })],
    });

    const api = this.buildHttpApi(this.resolveAppOrigins());

    const integration = (fn: IFunction, name: string): HttpLambdaIntegration =>
      new HttpLambdaIntegration(`${name}Integration`, fn);

    api.addRoutes({
      path: '/health',
      methods: [HttpMethod.GET],
      integration: integration(health, 'Health'),
    });
    api.addRoutes({
      path: '/quests/lines',
      methods: [HttpMethod.GET, HttpMethod.OPTIONS],
      integration: integration(getLines, 'GetLines'),
    });
    api.addRoutes({
      path: '/quests/me',
      methods: [HttpMethod.GET, HttpMethod.OPTIONS],
      integration: integration(getMe, 'GetMe'),
    });
    api.addRoutes({
      path: '/quests/me/position',
      methods: [HttpMethod.PUT, HttpMethod.OPTIONS],
      integration: integration(putPosition, 'PutPosition'),
    });
    api.addRoutes({
      path: '/quests/me/report-cards',
      methods: [HttpMethod.GET, HttpMethod.OPTIONS],
      integration: integration(getReportCards, 'GetReportCards'),
    });

    this.applyStageThrottling(api.defaultStage as HttpStage);

    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'ApiId', { value: api.apiId });
    new CfnOutput(this, 'TableName', { value: table.tableName });

    new StringParameter(this, 'ApiUrlParam', {
      parameterName: `${QuestsStack.SSM_PARAM_PREFIX}public/api-url`,
      stringValue: api.apiEndpoint,
    });

    new StringParameter(this, 'AppOriginsParam', {
      parameterName: `${QuestsStack.SSM_PARAM_PREFIX}app/origins`,
      stringValue: this.resolveAppOrigins(),
    });
  }

  private buildTable(): Table {
    return new Table(this, 'QuestsTable', {
      partitionKey: this.stringKey('pk'),
      sortKey: this.stringKey('sk'),
      billingMode: BillingMode.PAY_PER_REQUEST,
      tableClass: TableClass.STANDARD,
      pointInTimeRecovery: false,
      removalPolicy: RemovalPolicy.RETAIN,
      deletionProtection: true,
      timeToLiveAttribute: 'expiresAt',
    });
  }

  private buildHttpApi(appOrigins: string): HttpApi {
    const list = appOrigins
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    return new HttpApi(this, 'QuestsHttpApi', {
      apiName: 'gym-quests',
      corsPreflight: {
        allowOrigins: list,
        allowMethods: [
          CorsHttpMethod.GET,
          CorsHttpMethod.PUT,
          CorsHttpMethod.POST,
          CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['content-type', 'authorization'],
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
    serviceRoot: string
  ): IFunction {
    const entry = path.join(serviceRoot, 'src', 'lambdas', `${moduleName}.ts`);
    const logGroup = new LogGroup(this, `${constructId}LogGroup`, {
      logGroupName: `/aws/lambda/gym-quests-${moduleName}`,
      retention: RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const props: NodejsFunctionProps = {
      entry,
      handler: 'handler',
      runtime: Runtime.NODEJS_20_X,
      architecture: Architecture.X86_64,
      memorySize: 512,
      timeout: Duration.seconds(10),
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
