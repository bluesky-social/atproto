import {
  type Logger,
  type Meter,
  SeverityNumber,
  ValueType,
  diag,
  logs,
  metrics,
} from '@opentelemetry/api'
import type { DidString } from '@atproto/syntax'
import type { com } from './lexicons.js'
import { eventsLogger } from './logger.js'

export type SpacesMigrationStep = 'sweep' | 'publish'

const meter: Meter = metrics.getMeter('@atproto/pds')
const logger: Logger = logs.getLogger('@atproto/pds')

/**
 * Central hub for reporting PDS business events. Each method reports a single
 * event to every relevant sink in one call:
 *
 *  1. a pino logger      → stdout/stderr (docker logs)
 *  2. an OTEL counter    → aggregated metric (low-cardinality dimensions only)
 *  3. the OTEL Logs SDK  → structured, trace-correlated log record (full detail)
 *
 * This keeps the three concerns in sync: there is exactly one call site per
 * event, and the counter / log / attribute definitions live together here
 * rather than being duplicated and drifting across handlers.
 *
 * @note High-cardinality attributes (e.g. `did`, `clientId`) are included in
 * the pino and OTEL log records but deliberately kept OUT of the counters,
 * whose attributes must stay low-cardinality to avoid a metric-series
 * explosion.
 *
 * @note The OTEL counters and log records are no-ops unless the corresponding
 * OTEL exporter is configured (see ./telemetry.ts), so calling these methods is
 * always safe and essentially free when telemetry is disabled. Because the OTEL
 * logger's `emit()` captures the active span context, log records are
 * trace-correlated too.
 */
class EventReporter {
  #repoOpsWritten = meter.createCounter<{ kind: 'global' | 'space' }>(
    'repo.ops.written',
    {
      description: 'Repo operations committed locally, excluding repo imports',
      valueType: ValueType.INT,
    },
  )

  #subscribeReposEvents = meter.createCounter<{ type: string }>(
    'subscribe_repos.events',
    {
      description:
        'Events yielded per subscribeRepos subscriber, including replay and info messages',
      valueType: ValueType.INT,
    },
  )

  #subscribeReposOps = meter.createCounter('subscribe_repos.ops', {
    description:
      'Repo operations yielded per subscribeRepos subscriber, including replay',
    valueType: ValueType.INT,
  })

  #subscribeReposSubscribers = meter.createUpDownCounter(
    'subscribe_repos.subscribers',
    {
      description: 'Active subscribeRepos streams',
      valueType: ValueType.INT,
    },
  )

  #spaceRepoSyncs = meter.createCounter<{ method: 'getRepo' | 'listRepoOps' }>(
    'space.repo.syncs',
    {
      description:
        'Space repo syncs served (first listRepoOps pages and completed getRepo archives)',
      valueType: ValueType.INT,
    },
  )

  #spaceRepoOpsSynced = meter.createCounter<{
    method: 'getRepo' | 'listRepoOps'
  }>('space.repo.ops.synced', {
    description:
      'Space repo ops served by listRepoOps, or records in completed getRepo archives',
    valueType: ValueType.INT,
  })

  // Metric only: these traffic events are too frequent for per-event logs.
  repoOpsWritten(kind: 'global' | 'space', count: number) {
    this.#repoOpsWritten.add(count, { kind })
  }

  subscribeReposEmitted(
    type: 'commit' | 'sync' | 'identity' | 'account' | 'info',
    ops?: number,
  ) {
    this.#subscribeReposEvents.add(1, { type })
    if (ops !== undefined) this.#subscribeReposOps.add(ops)
  }

  subscribeReposSubscriber(): Disposable {
    this.#subscribeReposSubscribers.add(1)
    return {
      [Symbol.dispose]: () => this.#subscribeReposSubscribers.add(-1),
    }
  }

  spaceRepoSynced(
    method: 'getRepo' | 'listRepoOps',
    ops: number,
    startsSync = true,
  ) {
    if (startsSync) this.#spaceRepoSyncs.add(1, { method })
    this.#spaceRepoOpsSynced.add(ops, { method })
  }

  #accountCreatedCounter = meter.createCounter<{
    source: com.atproto.server.createAccount.$lxm | 'oauth'
    deactivated: boolean
  }>('account.created', {
    description: 'Number of accounts created on this PDS',
    valueType: ValueType.INT,
  })

  #sessionCreatedCounter = meter.createCounter<{
    source:
      | com.atproto.server.createAccount.$lxm
      | com.atproto.server.createSession.$lxm
      | 'oauth'
  }>('session.created', {
    description: 'Number of sessions created on this PDS',
    valueType: ValueType.INT,
  })

  #oauthAuthorizationCounter = meter.createCounter<{
    clientFirstParty: boolean
  }>('oauth.authorization', {
    description: 'Increased when an OAuth authorization is granted on this PDS',
    valueType: ValueType.INT,
  })

  #appViewRequestWait = meter.createHistogram('appview.request.limit.wait', {
    description:
      "Time a request to the AppView waited for this PDS's own request limit (PDS_BSKY_APP_VIEW_MAX_*); 0 when it was sent at once",
    unit: 'ms',
    valueType: ValueType.DOUBLE,
    advice: {
      // The 0 bucket holds the requests that did not queue. The default
      // longest wait (PDS_BSKY_APP_VIEW_MAX_QUEUE_MS) is 5000.
      explicitBucketBoundaries: [
        0, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000,
      ],
    },
  })

  #appViewRequestRejectedCounter = meter.createCounter<{
    reason: 'queue_full' | 'queue_timeout'
  }>('appview.request.limit.rejected', {
    description:
      "Requests to the AppView that this PDS's own request limit turned away (never sent to the AppView)",
    valueType: ValueType.INT,
  })

  #accountDeletionCompletedCounter = meter.createCounter(
    'account.deletion.completed',
    {
      description: 'Account deletions whose data this PDS finished removing',
      valueType: ValueType.INT,
    },
  )

  #accountDeletionStuckCounter = meter.createCounter('account.deletion.stuck', {
    description:
      'Sweeps that found a hidden store whose account still exists, past the removal delay',
    valueType: ValueType.INT,
  })

  #accountDeletionFailureCounter = meter.createCounter(
    'account.deletion.failure',
    {
      description:
        'Failed removals of deleted accounts data, each retried until it succeeds',
      valueType: ValueType.INT,
    },
  )

  #actorStoreUnreadableCounter = meter.createCounter('actor_store.unreadable', {
    description:
      'Opens of an actor store that has no schema, whose account must be deleted or its store restored',
    valueType: ValueType.INT,
  })

  #spacesStoreMigratedCounter = meter.createCounter(
    'spaces_migration.store_migrated',
    {
      description: 'Actor stores migrated by the spaces migration sweep',
      valueType: ValueType.INT,
    },
  )

  #spacesKemPublishedCounter = meter.createCounter(
    'spaces_migration.kem_published',
    {
      description: 'KEM keys published by the spaces migration',
      valueType: ValueType.INT,
    },
  )

  #spacesUnpublishableCounter = meter.createCounter<{ reason: string }>(
    'spaces_migration.unpublishable',
    {
      description: 'Accounts whose KEM key this host cannot publish',
      valueType: ValueType.INT,
    },
  )

  #spacesFailureCounter = meter.createCounter<{
    step: SpacesMigrationStep
    status: string
  }>('spaces_migration.failure', {
    description: 'Failed spaces migration steps',
    valueType: ValueType.INT,
  })

  #spacesPlcBackoffCounter = meter.createCounter(
    'spaces_migration.plc_backoff',
    {
      description: 'Times the spaces migration backed off because of PLC',
      valueType: ValueType.INT,
    },
  )

  #spacesStatsDriftCounter = meter.createCounter(
    'spaces_migration.stats_drift',
    {
      description:
        'Writes after which the spaces migration stats were impossible',
      valueType: ValueType.INT,
    },
  )

  /**
   * Fans a single event out to both the pino logger (stdout/stderr) and the
   * OTEL Logs SDK (structured record).
   *
   * @note this method should never throw
   */
  #log(
    eventName: string,
    attributes: Record<string, string | number | boolean | undefined>,
    level: 'info' | 'error' = 'info',
  ) {
    try {
      logger.emit({
        eventName,
        severityNumber:
          level === 'error' ? SeverityNumber.ERROR : SeverityNumber.INFO,
        attributes,
      })
      eventsLogger[level]({ eventName, ...attributes })
    } catch (err) {
      diag.error(`Failed to log event ${eventName}:`, err)
    }
  }

  accountCreated({
    source,
    did,
    invited,
    deactivated,
    clientId,
  }: {
    source: com.atproto.server.createAccount.$lxm | 'oauth'
    did: DidString
    invited: boolean
    deactivated: boolean
    clientId?: string
  }) {
    this.#log('account.created', {
      source,
      did,
      invited,
      deactivated,
      clientId,
    })
    this.#accountCreatedCounter.add(1, { source, deactivated })
  }

  signedIn({ did, clientId }: { did: DidString; clientId?: string }) {
    this.#log('account.signed-in', { did, clientId })
  }

  sessionCreated({
    source,
    did,
    clientId,
  }: {
    source:
      | 'oauth'
      | com.atproto.server.createAccount.$lxm
      | com.atproto.server.createSession.$lxm
    did: DidString
    clientId?: string
  }) {
    this.#log('session.created', { source, did, clientId })
    this.#sessionCreatedCounter.add(1, { source })
  }

  sessionRefreshed({
    source,
    did,
    clientId,
  }: {
    source: 'oauth' | com.atproto.server.refreshSession.$lxm
    did: DidString
    clientId?: string
  }) {
    this.#log('session.refreshed', { source, did, clientId })
  }

  oauthAuthorized({
    did,
    clientId,
    clientTrusted,
    clientFirstParty,
    clientConfidential,
  }: {
    did: DidString
    clientId: string
    clientTrusted: boolean
    clientFirstParty: boolean
    clientConfidential: boolean
  }) {
    this.#log('oauth.authorized', {
      did,
      clientId,
      clientTrusted,
      clientFirstParty,
      clientConfidential,
    })
    this.#oauthAuthorizationCounter.add(1, { clientFirstParty })
  }

  /**
   * Metric only, with no log record: this is called for every request sent to
   * the AppView.
   */
  appViewRequestGranted({ waitMs }: { waitMs: number }) {
    this.#appViewRequestWait.record(waitMs)
  }

  /**
   * Metric only: the XRPC error handler already logs the 429 this becomes.
   */
  appViewRequestRejected({
    reason,
  }: {
    reason: 'queue_full' | 'queue_timeout'
  }) {
    this.#appViewRequestRejectedCounter.add(1, { reason })
  }

  // The account deleter's counters. It logs each event itself, on the
  // `account-deletion` logger.

  accountDeletionCompleted() {
    this.#accountDeletionCompletedCounter.add(1)
  }

  accountDeletionStuck() {
    this.#accountDeletionStuckCounter.add(1)
  }

  accountDeletionFailure() {
    this.#accountDeletionFailureCounter.add(1)
  }

  /**
   * An actor store that has no schema: its repo is gone, so only deleting the
   * account, or restoring its store, fixes it.
   */
  actorStoreUnreadable(did: DidString) {
    this.#log('actor_store.unreadable', { did }, 'error')
    this.#actorStoreUnreadableCounter.add(1)
  }

  // The spaces migration's counters. Its workers log each event themselves, on
  // the `spaces-migration` logger.

  spacesMigrationStoreMigrated() {
    this.#spacesStoreMigratedCounter.add(1)
  }

  spacesMigrationKemPublished() {
    this.#spacesKemPublishedCounter.add(1)
  }

  spacesMigrationUnpublishable(reason: string) {
    this.#spacesUnpublishableCounter.add(1, { reason })
  }

  spacesMigrationFailure(step: SpacesMigrationStep, status: string) {
    this.#spacesFailureCounter.add(1, { step, status })
  }

  spacesMigrationPlcBackoff() {
    this.#spacesPlcBackoffCounter.add(1)
  }

  spacesMigrationStatsDrift() {
    this.#spacesStatsDriftCounter.add(1)
  }
}

export const events = new EventReporter()
