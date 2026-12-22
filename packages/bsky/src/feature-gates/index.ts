import { GrowthBookClient } from '@growthbook/growthbook'
import type express from 'express'
import { featureGatesLogger } from '../logger.js'
import { Gate, IGNORE_METRICS_FOR_GATES } from './gates.js'
import { MetricsClient } from './metrics.js'
import type {
  CheckedFeatureGatesMap,
  ScopedFeatureGatesClient,
  UserContext,
} from './types.js'
import {
  extractUserContextFromGrowthbookUserContext,
  mergeUserContexts,
  normalizeUserContext,
  parsedUserContextToTrackingMetadata,
} from './utils.js'

/**
 * We want this to be sufficiently high that we don't time out under
 * normal conditions, but not so high that it takes too long to boot
 * the server.
 */
const FETCH_TIMEOUT = 3e3 // 3 seconds

/**
 * StatSig used to default to every 10s, but I think 1m is fine
 */
const REFETCH_INTERVAL = 60e3 // 1 minute

/**
 * These need to match what the client sends
 */
export const ANALYTICS_HEADER_DEVICE_ID = 'x-atproto-device-id'
export const ANALYTICS_HEADER_SESSION_ID = 'x-atproto-session-id'

export { type ScopedFeatureGatesClient } from './types.js'

export class FeatureGatesClient {
  private ready = false
  private destroyed = false
  private client?: GrowthBookClient
  private refreshInterval?: NodeJS.Timeout
  private metrics: MetricsClient

  /**
   * Easy access to the `Gate` enum for consumers of this class, so they don't
   * need to import it separately.
   */
  Gate = Gate

  constructor(
    private config: {
      growthBookApiHost?: string
      growthBookClientKey?: string
      eventProxyTrackingEndpoint?: string
    },
  ) {
    this.metrics = new MetricsClient({
      trackingEndpoint: config.eventProxyTrackingEndpoint,
    })
  }

  async start() {
    if (this.destroyed) return
    if (!this.config.growthBookApiHost || !this.config.growthBookClientKey) {
      featureGatesLogger.info(
        {},
        'feature gates not configured, skipping initialization',
      )
      return
    }

    try {
      this.client = new GrowthBookClient({
        apiHost: this.config.growthBookApiHost,
        clientKey: this.config.growthBookClientKey,
        onFeatureUsage: async (feature, result, userContext) => {
          if (IGNORE_METRICS_FOR_GATES.has(feature as Gate)) return

          await this.metrics.track(
            'feature:viewed',
            {
              featureId: feature,
              featureResultValue: result.value,
              experimentId: result.experiment?.key,
              variationId: result.experimentResult?.key,
            },
            parsedUserContextToTrackingMetadata(
              extractUserContextFromGrowthbookUserContext(userContext),
            ),
          )
        },
        trackingCallback: async (experiment, result, userContext) => {
          /**
           * Experiments are only fired in a feature gate has an Experiment
           * attached in Growthbook. Howerver, we want to be extra sure that a
           * misconfigured experiment doesn't result in a huge increase in events, so we
           * protect this here.
           */
          if (
            result.featureId &&
            IGNORE_METRICS_FOR_GATES.has(result.featureId as Gate)
          )
            return

          await this.metrics.track(
            'experiment:viewed',
            {
              experimentId: experiment.key,
              variationId: result.key,
            },
            parsedUserContextToTrackingMetadata(
              extractUserContextFromGrowthbookUserContext(userContext),
            ),
          )
        },
      })

      const { source, error } = await this.client.init({
        timeout: FETCH_TIMEOUT,
      })
      if (this.destroyed) return

      /**
       * This does not necessarily mean that the client completely failed,
       * since it could just be that the request timed out. It may succeed
       * after the timeout, or later during refreshes.
       *
       * @see https://docs.growthbook.io/lib/node#error-handling
       */
      if (error) {
        featureGatesLogger.error(
          { err: error, source },
          'Client failed to initialize normally',
        )
      }

      /**
       * Set up periodic refresh of feature definitions
       *
       * @see https://docs.growthbook.io/lib/node#refreshing-features
       */
      this.refreshInterval = setInterval(async () => {
        try {
          await this.client?.refreshFeatures({
            timeout: FETCH_TIMEOUT,
          })
        } catch (err) {
          featureGatesLogger.error({ err }, 'Failed to refresh features')
        }
      }, REFETCH_INTERVAL)

      /* Ready or not, here we come */
      this.ready = true
    } catch (err) {
      featureGatesLogger.error({ err }, 'Client initialization failed')
    }
  }

  async destroy() {
    this.destroyed = true
    this.ready = false
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval)
      this.refreshInterval = undefined
    }
    try {
      this.client?.destroy()
    } finally {
      this.client = undefined
      await this.metrics.stop()
    }
  }

  async [Symbol.asyncDispose]() {
    await this.destroy()
  }

  /**
   * Evaluate multiple feature gates for a given user, returning a map of gate
   * ID to boolean result.
   */
  private checkGates(
    gates: Gate[],
    userContext: UserContext,
  ): CheckedFeatureGatesMap {
    const gb = this.client
    const attributes = normalizeUserContext(userContext)
    if (!gb || !this.ready) return new Map(gates.map((g) => [g, false]))
    return new Map(gates.map((g) => [g, gb.isOn(g, { attributes })]))
  }

  scope(scopedUserContext: UserContext): ScopedFeatureGatesClient {
    /*
     * Create initial deviceId and sessionId values for the scoped client, to
     * be used throughout this request lifecycle.
     */
    const base = normalizeUserContext(scopedUserContext)
    return {
      Gate: this.Gate,
      checkGates: (
        gates: Gate[],
        userContextOverrides?: Pick<UserContext, 'did'>,
      ) => {
        const userContext = mergeUserContexts(base, userContextOverrides)
        return this.checkGates(gates, userContext)
      },
      checkGate: (gate: Gate, userContextOverrides?: UserContext) => {
        const userContext = mergeUserContexts(base, userContextOverrides)
        return this.checkGates([gate], userContext).get(gate) || false
      },
    }
  }

  /**
   * Parse properties available in XRPC handlers to `UserContext`. The returned
   * proeprties are used as GrowthBook `attributes` as well as the metadata
   * payload for our analytics events. This ensures that the same user properties
   * are used for both feature gate targeting and analytics.
   */
  parseUserContextFromHandler({
    viewer,
    req,
  }: {
    /**
     * The user's DID
     */
    viewer: string | null
    /**
     * The express request object, used to extract analytics headers for the user context
     */
    req: express.Request
  }): UserContext {
    const deviceId = req.header(ANALYTICS_HEADER_DEVICE_ID)
    const sessionId = req.header(ANALYTICS_HEADER_SESSION_ID)

    return normalizeUserContext({
      did: viewer,
      deviceId,
      sessionId,
    })
  }
}
