import type { TimeZoneLookup } from '../../../packages/sigv4-time-zone-lookup/src/TimeZoneLookup.js';

import { DefaultQuestLineCatalogueFactory } from '../../../services/quests/src/catalogue/DefaultQuestLineCatalogueFactory.js';
import { QuestLineCatalogue } from '../../../services/quests/src/catalogue/QuestLineCatalogue.js';
import type { EventPublisher } from '../../../services/quests/src/events/EventPublisher.js';
import { QuestsService } from '../../../services/quests/src/service/QuestsService.js';
import type {
  DeferredEventRecord,
  QuestHeaderWrite,
  QuestLineWrite,
  QuestRepository,
  QuestWrite,
  QuestWriteOutcome,
} from '../../../services/quests/src/state/QuestRepository.js';
import type {
  QuestLineStateRecord,
  QuestUserHeaderRecord,
  ReportCardRecord,
} from '../../../services/quests/src/state/QuestStateRecord.js';
import type { Clock } from '../../../services/quests/src/util/Clock.js';
import type { IdGenerator } from '../../../services/quests/src/util/IdGenerator.js';
import { DefaultWorkoutKindRegistryFactory } from '../../../services/quests/src/work/DefaultWorkoutKindRegistryFactory.js';

export class StubClock implements Clock {
  public constructor(public current: string) {}
  public nowIso(): string {
    return this.current;
  }
  public nowSeconds(): number {
    return Math.floor(Date.parse(`${this.current}Z`) / 1000);
  }
}

export class SequentialIdGenerator implements IdGenerator {
  private cursor = 0;
  public newId(): string {
    this.cursor += 1;
    return `id-${this.cursor}`;
  }
}

export class RecordingEventPublisher implements EventPublisher {
  public readonly events: Array<{ detailType: string; detail: Record<string, unknown> }> = [];
  public async publish(detailType: string, detail: Record<string, unknown>): Promise<void> {
    this.events.push({ detailType, detail });
  }
}

export class StubTimeZoneLookup implements TimeZoneLookup {
  public constructor(private zone: string | null = null) {}
  public setZone(zone: string | null): void {
    this.zone = zone;
  }
  public async lookup(_userId: string): Promise<string | null> {
    void _userId;
    return this.zone;
  }
}

export class InMemoryQuestRepository implements QuestRepository {
  public readonly headers: Map<string, QuestUserHeaderRecord> = new Map();
  public readonly lines: Map<string, QuestLineStateRecord> = new Map();
  public readonly processed: Map<string, readonly DeferredEventRecord[]> = new Map();
  public readonly reportCards: Map<string, ReportCardRecord> = new Map();

  private key(userId: string, questLineId: string): string {
    return `${userId}#${questLineId}`;
  }

  public async getHeader(userId: string): Promise<QuestUserHeaderRecord | null> {
    return this.headers.get(userId) ?? null;
  }

  public async getLine(userId: string, questLineId: string): Promise<QuestLineStateRecord | null> {
    return this.lines.get(this.key(userId, questLineId)) ?? null;
  }

  public async listLines(userId: string): Promise<readonly QuestLineStateRecord[]> {
    const out: QuestLineStateRecord[] = [];
    for (const [k, v] of this.lines) {
      if (k.startsWith(`${userId}#`)) out.push(v);
    }
    return out;
  }

  public async listReportCards(userId: string): Promise<readonly ReportCardRecord[]> {
    const out: ReportCardRecord[] = [];
    for (const [k, v] of this.reportCards) {
      if (k.startsWith(`${userId}#`)) out.push(v);
    }
    return out;
  }

  public async applyWorkout(write: QuestWrite): Promise<QuestWriteOutcome> {
    const processedKey = `${write.header.userId}#${write.eventId}`;
    if (this.processed.has(processedKey)) {
      return {
        kind: 'alreadyProcessed',
        deferredEvents: this.processed.get(processedKey) ?? [],
      };
    }
    const header = this.headers.get(write.header.userId) ?? null;
    const headerVersion = header?.version ?? 0;
    if (write.expectedHeaderVersion !== null && headerVersion !== write.expectedHeaderVersion) {
      return { kind: 'conflict' };
    }
    if (write.expectedHeaderVersion === null && header !== null) {
      return { kind: 'conflict' };
    }
    const lineKey = this.key(write.line.userId, write.line.questLineId);
    const storedLine = this.lines.get(lineKey) ?? null;
    const lineVersion = storedLine?.version ?? 0;
    if (write.expectedLineVersion !== null && lineVersion !== write.expectedLineVersion) {
      return { kind: 'conflict' };
    }
    if (write.expectedLineVersion === null && storedLine !== null) {
      return { kind: 'conflict' };
    }
    this.headers.set(write.header.userId, write.header);
    this.lines.set(lineKey, write.line);
    this.processed.set(processedKey, write.deferredEvents);
    for (const card of write.reportCards ?? []) {
      const cardKey = `${card.userId}#${card.questLineId}#${card.stageId}`;
      if (!this.reportCards.has(cardKey)) {
        this.reportCards.set(cardKey, card);
      }
    }
    return { kind: 'applied' };
  }

  public async putHeaderAndLine(
    headerWrite: QuestHeaderWrite,
    lineWrite: QuestLineWrite | null
  ): Promise<QuestWriteOutcome> {
    const stored = this.headers.get(headerWrite.current.userId) ?? null;
    if (stored === null && headerWrite.current.version !== 0) {
      return { kind: 'conflict' };
    }
    if (stored !== null && stored.version !== headerWrite.current.version) {
      return { kind: 'conflict' };
    }
    if (lineWrite !== null) {
      const lineKey = this.key(lineWrite.current.userId, lineWrite.current.questLineId);
      const storedLine = this.lines.get(lineKey) ?? null;
      if (storedLine === null && lineWrite.current.version !== 0) {
        return { kind: 'conflict' };
      }
      if (storedLine !== null && storedLine.version !== lineWrite.current.version) {
        return { kind: 'conflict' };
      }
      this.lines.set(lineKey, lineWrite.next);
    }
    this.headers.set(headerWrite.next.userId, headerWrite.next);
    return { kind: 'applied' };
  }
}

export interface BuiltQuestsService {
  readonly service: QuestsService;
  readonly repo: InMemoryQuestRepository;
  readonly catalogue: QuestLineCatalogue;
  readonly events: RecordingEventPublisher;
  readonly timeZones: StubTimeZoneLookup;
  readonly clock: StubClock;
}

export function buildQuestsService(
  opts: { now?: string; zone?: string; catalogue?: QuestLineCatalogue } = {}
): BuiltQuestsService {
  const catalogue = opts.catalogue ?? DefaultQuestLineCatalogueFactory.create();
  const kinds = DefaultWorkoutKindRegistryFactory.create();
  const repo = new InMemoryQuestRepository();
  const events = new RecordingEventPublisher();
  const timeZones = new StubTimeZoneLookup(opts.zone ?? 'Australia/Sydney');
  const clock = new StubClock(opts.now ?? '2027-01-01T00:00:00');
  const ids = new SequentialIdGenerator();
  const service = new QuestsService({
    repo,
    catalogue,
    kinds,
    events,
    timeZones,
    clock,
    ids,
  });
  return { service, repo, catalogue, events, timeZones, clock };
}
