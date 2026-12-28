import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { defaultProvider } from '@aws-sdk/credential-provider-node';

import { HttpAuthMeClient } from '../auth/AuthMeClient.js';
import { NodemailerReminderChannel } from '../channels/NodemailerReminderChannel.js';
import { SsmConfigLoader } from '../config/SsmConfigLoader.js';
import type { RemindersConfig } from '../config/RemindersConfig.js';
import type { Env } from '../Env.js';
import { HttpProgressTodayClient } from '../progress/ProgressTodayClient.js';
import { DynamoReminderRepository } from '../reminders/DynamoReminderRepository.js';
import { RemindersService } from '../reminders/RemindersService.js';
import { JwksJwtVerifier } from '../tokens/JwksJwtVerifier.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { SignedTokens } from '../tokens/SignedTokens.js';
import { SystemClock } from '../util/Clock.js';
import { CryptoIdGenerator } from '../util/IdGenerator.js';

/**
 * Bundle of production-wired dependencies shared across every
 * Lambda in the reminders service. Cached across warm invocations
 * so SSM reads, the JWKS prime and the SMTP connection pool run
 * exactly once per cold start.
 */
export interface RemindersRuntime {
  readonly service: RemindersService;
  readonly channel: NodemailerReminderChannel;
  readonly verifier: JwtVerifier;
  readonly tokens: SignedTokens;
  readonly clock: SystemClock;
  readonly config: RemindersConfig;
  readonly env: Env;
}

export class RemindersRuntimeFactory {
  private constructor() {
    // utility class; never instantiated
  }

  public static async build(env: Env): Promise<RemindersRuntime> {
    const dynamoClient = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: env.AWS_REGION })
    );
    const ssmClient = new SSMClient({ region: env.AWS_REGION });
    const config = await new SsmConfigLoader(ssmClient, env.SSM_PARAM_PREFIX).load();
    const clock = new SystemClock();
    const ids = new CryptoIdGenerator();
    const tokens = new SignedTokens(config.signingKey);
    const repo = new DynamoReminderRepository(dynamoClient, env.REMINDERS_TABLE_NAME);
    const channel = new NodemailerReminderChannel(
      {
        host: config.smtpHost,
        port: config.smtpPort,
        user: config.smtpUser,
        pass: config.smtpPass,
      },
      env.FROM_EMAIL
    );
    const progress = new HttpProgressTodayClient(
      env.PROGRESS_INTERNAL_API_URL,
      env.AWS_REGION,
      defaultProvider()
    );
    const authMe = new HttpAuthMeClient(config.authPublicApiUrl);
    const service = new RemindersService({
      repo,
      channel,
      progress,
      authMe,
      tokens,
      clock,
      ids,
      dailyCap: env.DAILY_EMAIL_CAP,
      unsubscribeBaseUrl: env.UNSUBSCRIBE_BASE_URL,
      countdownBaseUrl: env.COUNTDOWN_BASE_URL,
      openAppUrl: config.openAppUrl,
    });
    const verifier = new JwksJwtVerifier(config.jwksUrl, config.jwtIssuer, config.jwtAudience);
    return { service, channel, verifier, tokens, clock, config, env };
  }
}
