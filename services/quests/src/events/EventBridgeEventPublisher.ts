import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';

import type { EventPublisher } from './EventPublisher.js';

/**
 * EventBridge-backed `EventPublisher`. Mirrors the shape used by
 * `services/progress` so events emitted here carry the same bus
 * name and a consistent `source`.
 */
export class EventBridgeEventPublisher implements EventPublisher {
  public constructor(
    private readonly client: EventBridgeClient,
    private readonly busName: string,
    private readonly source: string = 'gym.quests'
  ) {}

  public async publish(detailType: string, detail: Record<string, unknown>): Promise<void> {
    const response = await this.client.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: this.busName,
            Source: this.source,
            DetailType: detailType,
            Detail: JSON.stringify(detail),
          },
        ],
      })
    );
    const failed = response.FailedEntryCount ?? 0;
    if (failed > 0) {
      throw new Error(`EventBridgeEventPublisher: ${failed} failed entries`);
    }
  }
}
