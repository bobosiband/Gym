import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { HttpTimeZoneLookup, type LookupFetch } from '@gym/sigv4-time-zone-lookup';

import { DefaultQuestLineCatalogueFactory } from '../catalogue/DefaultQuestLineCatalogueFactory.js';
import type { QuestLineCatalogue } from '../catalogue/QuestLineCatalogue.js';
import type { QuestsConfig } from '../config/QuestsConfig.js';
import { SsmConfigLoader } from '../config/SsmConfigLoader.js';
import type { Env } from '../Env.js';
import { EventBridgeEventPublisher } from '../events/EventBridgeEventPublisher.js';
import { DynamoQuestRepository } from '../state/DynamoQuestRepository.js';
import { JwksJwtVerifier } from '../tokens/JwksJwtVerifier.js';
import type { JwtVerifier } from '../tokens/JwtVerifier.js';
import { SystemClock } from '../util/Clock.js';
import { CryptoIdGenerator } from '../util/IdGenerator.js';
import { DefaultWorkoutKindRegistryFactory } from '../work/DefaultWorkoutKindRegistryFactory.js';
import { QuestsService } from './QuestsService.js';

export interface QuestsRuntime {
  readonly service: QuestsService;
  readonly verifier: JwtVerifier;
  readonly catalogue: QuestLineCatalogue;
  readonly config: QuestsConfig;
  readonly env: Env;
}

const lookupFetch: LookupFetch = async (input, init) => {
  const response = await fetch(input, init);
  return {
    ok: response.ok,
    status: response.status,
    text: () => response.text(),
  };
};

export class QuestsRuntimeFactory {
  private constructor() {
    // utility class; never instantiated
  }

  public static async build(env: Env): Promise<QuestsRuntime> {
    const dynamoClient = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: env.AWS_REGION })
    );
    const ssmClient = new SSMClient({ region: env.AWS_REGION });
    const eventsClient = new EventBridgeClient({ region: env.AWS_REGION });
    const config = await new SsmConfigLoader(ssmClient, env.SSM_PARAM_PREFIX).load();
    const clock = new SystemClock();
    const ids = new CryptoIdGenerator();
    const catalogue = DefaultQuestLineCatalogueFactory.create();
    const kinds = DefaultWorkoutKindRegistryFactory.create();
    const timeZones = new HttpTimeZoneLookup({
      progressApiUrl: env.PROGRESS_INTERNAL_API_URL,
      region: env.AWS_REGION,
      credentials: defaultProvider(),
      httpFetch: lookupFetch,
    });
    const service = new QuestsService({
      repo: new DynamoQuestRepository(dynamoClient, env.QUESTS_TABLE_NAME, clock),
      catalogue,
      kinds,
      events: new EventBridgeEventPublisher(eventsClient, env.EVENT_BUS_NAME),
      timeZones,
      clock,
      ids,
    });
    const verifier = new JwksJwtVerifier(config.jwksUrl, config.jwtIssuer, config.jwtAudience);
    return { service, verifier, catalogue, config, env };
  }
}
