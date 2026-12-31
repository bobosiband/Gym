import type { AchievementsApiClient } from '../api/AchievementsApiClient.js';
import type { AuthApiClient } from '../api/AuthApiClient.js';
import type { CatalogueApiClient } from '../api/CatalogueApiClient.js';
import type { LoggingApiClient } from '../api/LoggingApiClient.js';
import type { ProgressApiClient } from '../api/ProgressApiClient.js';
import type { QuestsApiClient } from '../api/QuestsApiClient.js';
import type { RemindersApiClient } from '../api/RemindersApiClient.js';
import type { AuthorizedRequest } from '../auth/AuthorizedRequest.js';
import type { SessionManager } from '../auth/SessionManager.js';
import type { ExerciseCounterRegistry } from '../counters/ExerciseCounterRegistry.js';
import type { Navigator as AppNavigator } from '../routing/Navigator.js';

/**
 * Resolver for the browser's current IANA time zone. Extracted so
 * screens can inject a deterministic stub in tests without going
 * through `Intl`.
 */
export type TimeZoneResolver = () => string;

/**
 * Dependency bundle passed down through React context so that
 * screens receive their collaborators by injection rather than by
 * importing singletons. Tests build this record directly with
 * in-memory fakes.
 *
 * `progressApi`, `remindersApi` and `achievementsApi` are `null` when
 * their respective VITE_* URLs are unset. Screens that read these
 * must hide their section cleanly in that case; see {@link Env.load}
 * for the policy.
 */
export interface AppDependencies {
  readonly authApi: AuthApiClient;
  readonly loggingApi: LoggingApiClient;
  readonly catalogueApi: CatalogueApiClient;
  readonly progressApi: ProgressApiClient | null;
  readonly remindersApi: RemindersApiClient | null;
  readonly achievementsApi: AchievementsApiClient | null;
  readonly questsApi: QuestsApiClient | null;
  readonly session: SessionManager;
  readonly authorized: AuthorizedRequest;
  readonly navigator: AppNavigator;
  readonly newIdempotencyKey: () => string;
  readonly exerciseCounters: ExerciseCounterRegistry;
  readonly resolveTimeZone: TimeZoneResolver;
}
