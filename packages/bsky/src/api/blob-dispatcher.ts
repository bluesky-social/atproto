import { Agent, type Dispatcher, Pool, interceptors } from 'undici'
import {
  isUnicastIp,
  unicastLookup,
  untrustedDestinationInterceptor,
} from '@atproto-labs/fetch-node'
import type { ServerConfig } from '../config.js'
import { RETRYABLE_HTTP_STATUS_CODES } from '../util/retry.js'

/** Lets blob requests to the operator's own PDSes skip their rate limits. */
export const RATE_LIMIT_BYPASS_HEADER = 'x-ratelimit-bypass'

export function createBlobDispatcher(cfg: ServerConfig): Dispatcher {
  const baseDispatcher = new Agent({
    allowH2: cfg.proxyAllowHTTP2, // This is experimental
    connectTimeout: cfg.proxyConnectTimeout,
    headersTimeout: cfg.proxyHeadersTimeout,
    maxResponseSize: cfg.proxyMaxResponseSize,
    bodyTimeout: cfg.proxyBodyTimeout,
    factory: cfg.disableSsrfProtection
      ? undefined
      : (origin, opts) => {
          const { protocol, hostname } =
            origin instanceof URL ? origin : new URL(origin)
          if (protocol !== 'https:') {
            throw new Error(`Forbidden protocol "${protocol}"`)
          }
          if (isUnicastIp(hostname) === false) {
            throw new Error('Hostname resolved to non-unicast address')
          }
          return new Pool(origin, opts)
        },
    connect: {
      lookup: cfg.disableSsrfProtection ? undefined : unicastLookup,
    },
  })

  return baseDispatcher.compose(
    // compose() wraps in list order, so the first interceptor is the innermost
    // one: the requests the redirect and retry interceptors dispatch again are
    // reported too. The PDSes blobs are fetched from are named in DID
    // documents.
    cfg.disableSsrfProtection
      ? noopInterceptor
      : untrustedDestinationInterceptor,
    interceptors.redirect({
      maxRedirections: 10,
      throwOnMaxRedirect: true,
      // A PDS may redirect to another origin, such as a presigned S3 URL,
      // which must not receive the bypass key.
      stripHeadersOnCrossOriginRedirect: [RATE_LIMIT_BYPASS_HEADER],
    }),
    interceptors.retry({
      statusCodes: [...RETRYABLE_HTTP_STATUS_CODES].filter(
        (statusCode) => statusCode !== 429,
      ),
      methods: ['GET', 'HEAD'],
      maxRetries: cfg.proxyMaxRetries,
    }),
    interceptors.retry({
      statusCodes: [429],
      errorCodes: [],
      methods: ['GET', 'HEAD'],
      maxRetries: 0,
    }),
  )
}

// https://github.com/nodejs/undici/pull/5443
const noopInterceptor: Dispatcher.DispatcherComposeInterceptor = (dispatch) =>
  dispatch
