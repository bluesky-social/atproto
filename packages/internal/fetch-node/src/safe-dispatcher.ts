import type { LookupFunction } from 'node:net'
import { Agent, Dispatcher } from 'undici'
import {
  DEFAULT_FORBIDDEN_DOMAIN_NAMES,
  type ProtocolConfig,
  checkForbiddenDomainNamePolicy,
  checkHostHeaderPolicy,
  checkProtocolPolicy,
} from '@atproto-labs/fetch'
import {
  DEFAULT_BODY_TIMEOUT,
  DEFAULT_HEADERS_TIMEOUT,
  DEFAULT_MAX_RESPONSE_SIZE,
  DEFAULT_REQUEST_TIMEOUT,
} from './constants.js'
import { createLimitedLookup } from './dns/lookup.js'
import { checkUnicastPolicy, createUnicastLookup } from './dns/unicast.js'
import {
  type RequestLimiterOptions,
  limiterInterceptor,
} from './interceptors/request-limiter.js'
import { requestTimeoutInterceptor } from './interceptors/request-timeout.js'
import { type UrlCheck, urlCheckInterceptor } from './interceptors/url-check.js'
import { isDefined, isFunction } from './util.js'

// The part of the interceptors' API that the options and the errors of
// {@link buildSafeDispatcher} expose.
export {
  RequestLimitExceededError,
  type RequestLimiterOptions,
} from './interceptors/request-limiter.js'
export { RequestTimeoutError } from './interceptors/request-timeout.js'
export type { UrlCheck } from './interceptors/url-check.js'

/**
 * The `Dispatcher` of the undici 8 that {@link buildSafeDispatcher} builds its
 * agent from, whatever undici Node.js bundles. It says nothing of the checks of
 * the dispatcher: {@link buildSafeDispatcher} returns one.
 */
export { Dispatcher }

export type SafeDispatcherOptions = {
  allowH2?: boolean

  /**
   * Maximum time, in milliseconds, between the end of the request and the
   * response headers. Every 1xx response restarts it. `0` or `Infinity`
   * disables it.
   *
   * @default 10e3
   */
  headersTimeout?: number

  /**
   * Maximum time, in milliseconds, to send a request, its body included, from
   * when it is dispatched (once the {@link limiter} grants it). It bounds a
   * request body that arrives slowly, which {@link headersTimeout} does not.
   *
   * The start of the response stands in for the end of the request: a request whose response has not
   * started `requestTimeout` after it was dispatched fails with a
   * {@link RequestTimeoutError}. `0` or `Infinity` disables it.
   *
   * @default 300e3
   */
  requestTimeout?: number

  /**
   * Maximum time, in milliseconds, between two chunks of the response body.
   * `0` or `Infinity` disables it.
   *
   * @default 10e3
   */
  bodyTimeout?: number

  /**
   * Maximum size, in bytes, of a response body as received, before any
   * content-encoding is decoded. `Infinity` disables it.
   *
   * @default 512 * 1024
   */
  maxResponseSize?: number

  /**
   * The default of {@link allowCustomPort}, {@link allowHttp} and
   * {@link allowPrivateIps}: disable it only for hosts the operator
   * configures, never for hosts users name.
   *
   * @default true
   */
  ssrfProtection?: boolean

  /** @default !ssrfProtection */
  allowCustomPort?: boolean

  /** @default !ssrfProtection */
  allowHttp?: boolean

  /**
   * When `false`, refuses an origin whose host is an IP literal.
   *
   * @default true
   */
  allowIpHost?: boolean

  /**
   * When `false`, refuses to connect to an address that is not unicast,
   * whether a hostname resolves to one or an IP literal is one.
   *
   * @default !ssrfProtection
   */
  allowPrivateIps?: boolean

  /**
   * Refuses these hostnames, and their subdomains for a `*.` entry.
   *
   * @default DEFAULT_FORBIDDEN_DOMAIN_NAMES
   */
  forbiddenDomainNames?: Iterable<string>

  /**
   * Without {@link allowPrivateIps}, resolves hostnames with `dns.lookup`
   * (through one limit that the whole process shares, see
   * {@link createLimitedLookup}) rather than a `dns.Resolver`, so that
   * `/etc/hosts` and search domains apply. With {@link allowPrivateIps},
   * hostnames are always resolved with `dns.lookup`, without that limit: the
   * hosts are the operator's, whose nameservers users cannot pick.
   *
   * @default false
   */
  useSystemDnsLookup?: boolean

  /**
   * Resolves hostnames in place of the lookup {@link allowPrivateIps} and
   * {@link useSystemDnsLookup} select. Without {@link allowPrivateIps}, the
   * addresses it returns are still checked.
   */
  lookup?: LookupFunction

  /**
   * Judges the origin of **every** request, including every redirect hop of
   * `fetch()`, before a connection is attempted, and before the checks the
   * options above select. This is the only place a redirect hop can be
   * vetoed: `fetch()` follows redirects internally, above the dispatcher.
   */
  checkUrl?: UrlCheck

  /** Limits how fast, and how many at once, requests are sent. */
  limiter?: RequestLimiterOptions
}

/**
 * The `dns.lookup` that {@link SafeDispatcherOptions.useSystemDnsLookup}
 * selects: one limit for the whole process, as each call holds a thread of
 * libuv's threadpool.
 */
let systemLookup: LookupFunction | undefined

/**
 * Builds an undici 8 `Agent`, whatever undici Node.js bundles, to send through
 * with its `request()` and `stream()`. The global `fetch()` of Node.js 22 and
 * 24 passes it handlers that undici 8 no longer accepts: send `fetch()`
 * requests through it with {@link createDispatcherFetch}, which translates
 * them.
 */
export function buildSafeDispatcher({
  allowH2,
  headersTimeout = DEFAULT_HEADERS_TIMEOUT,
  bodyTimeout = DEFAULT_BODY_TIMEOUT,
  requestTimeout = DEFAULT_REQUEST_TIMEOUT,
  maxResponseSize = DEFAULT_MAX_RESPONSE_SIZE,
  ssrfProtection = true,
  allowCustomPort = !ssrfProtection,
  allowHttp = !ssrfProtection,
  allowIpHost = true,
  allowPrivateIps = !ssrfProtection,
  forbiddenDomainNames = DEFAULT_FORBIDDEN_DOMAIN_NAMES,
  useSystemDnsLookup = false,
  lookup: lookupInput = useSystemDnsLookup && !allowPrivateIps
    ? (systemLookup ??= createLimitedLookup())
    : undefined,
  checkUrl,
  limiter: limiterOptions,
}: SafeDispatcherOptions = {}): Dispatcher {
  const lookupLocal = !allowPrivateIps
    ? createUnicastLookup({ lookup: lookupInput })
    : undefined
  const lookup: LookupFunction | undefined = lookupLocal ?? lookupInput

  // @NOTE Destroying the agent does not destroy the local lookup, which would
  // only cancel the lookups in flight: each ends on its own once the resolver
  // answers or times out.

  const agentOptions = {
    allowH2,
    // undici takes 0, not `Infinity`, for no limit.
    headersTimeout: headersTimeout === Infinity ? 0 : headersTimeout,
    bodyTimeout: bodyTimeout === Infinity ? 0 : bodyTimeout,
    // undici takes -1, not `Infinity`, for no limit.
    maxResponseSize: maxResponseSize === Infinity ? -1 : maxResponseSize,
    connect: { lookup },
  }

  const agent = new Agent(agentOptions)

  const limiter: Dispatcher.DispatcherComposeInterceptor | undefined =
    limiterOptions ? limiterInterceptor(limiterOptions) : undefined

  const timeout: Dispatcher.DispatcherComposeInterceptor | undefined =
    requestTimeout !== 0 && requestTimeout !== Infinity
      ? requestTimeoutInterceptor(requestTimeout)
      : undefined

  const urlCheck = buildUrlCheckInterceptor([
    checkUrl,
    buildProtocolCheck(allowHttp, allowCustomPort),
    !allowIpHost && checkHostHeaderPolicy,
    buildForbiddenDomainNameCheck(forbiddenDomainNames),
    !allowPrivateIps && checkUnicastPolicy,
  ])

  // Composed in list order, the first one innermost. The timeout is inside the
  // limiter, so that it starts when the request is granted, and the slot is
  // freed when it fires. The url check is outside the limiter, so that a
  // refused origin takes no slot.
  const interceptors = [timeout, limiter, urlCheck].filter(isDefined)

  if (interceptors.length === 0) return agent

  return agent.compose(interceptors)
}

/** The checks in order: the first reason one of them gives wins. */
function buildUrlCheck(
  checks: (UrlCheck | false | undefined)[],
): UrlCheck | undefined {
  const active = checks.filter(isFunction)
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  return (url) => {
    for (const check of active) {
      const reason = check(url)
      if (reason) return reason
    }
    return undefined
  }
}

function buildUrlCheckInterceptor(
  checks: (UrlCheck | false | undefined)[],
): Dispatcher.DispatcherComposeInterceptor | undefined {
  const urlCheck = buildUrlCheck(checks)
  if (!urlCheck) return undefined
  return urlCheckInterceptor(urlCheck)
}

/**
 * Only http: and https: origins reach a dispatcher: `fetch()` serves the other
 * schemes itself.
 */
function buildProtocolCheck(
  allowHttp: boolean,
  allowCustomPort: boolean,
): UrlCheck | undefined {
  if (allowHttp && allowCustomPort) return undefined
  const protocols: ProtocolConfig = {
    'http:': allowHttp && { allowCustomPort },
    'https:': { allowCustomPort },
  }
  return (url) => checkProtocolPolicy(url, protocols)
}

function buildForbiddenDomainNameCheck(
  forbiddenDomainNames: Iterable<string>,
): UrlCheck | undefined {
  const denySet = new Set<string>(forbiddenDomainNames)
  if (denySet.size === 0) return undefined
  return (url) => checkForbiddenDomainNamePolicy(url, denySet)
}
