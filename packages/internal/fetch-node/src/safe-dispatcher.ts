import type { WebSocket } from 'node:http'
import type { LookupFunction } from 'node:net'
import { Agent as Undici6Agent } from 'undici_v6' // NodeJS 22
import { Agent as Undici7Agent } from 'undici_v7' // NodeJS 24
import { Agent as Undici8Agent } from 'undici_v8' // NodeJS 26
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
import type { DispatchInterceptor } from './interceptors/dispatch-handler.js'
import { legacyInterceptor } from './interceptors/legacy-handler.js'
import {
  type RequestLimiterOptions,
  limiterInterceptor,
} from './interceptors/request-limiter.js'
import { requestTimeoutInterceptor } from './interceptors/request-timeout.js'
import { type UrlCheck, urlCheckInterceptor } from './interceptors/url-check.js'
import { isDefined, isFunction, parseVersion } from './util.js'

// The part of the interceptors' API that the options and the errors of
// {@link buildSafeDispatcher} expose.
export {
  RequestLimitExceededError,
  type RequestLimiterOptions,
} from './interceptors/request-limiter.js'
export { RequestTimeoutError } from './interceptors/request-timeout.js'
export type { UrlCheck } from './interceptors/url-check.js'

/**
 * The undici `Dispatcher` of the `@types/node` of the program, so that its
 * type follows the undici major those types describe. It says nothing of the
 * checks of the dispatcher: {@link buildSafeDispatcher} returns one.
 */
// @NOTE Read from the options of the `WebSocket` of `node:http`, which
// `@types/node` types with `undici-types`, rather than from the global
// `RequestInit`: with the DOM lib, the global `RequestInit` is the DOM's, which
// has no `dispatcher`.
export type Dispatcher = NonNullable<
  Extract<
    ConstructorParameters<typeof WebSocket>[1],
    { dispatcher?: unknown; protocols?: unknown }
  >['dispatcher']
>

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
   * The end of a request cannot be observed on every undici major, so the
   * start of the response stands in for it: a request whose response has not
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
   * hostnames are always resolved with `dns.lookup`.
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
 * Builds an undici `Agent` of the major version that Node.js bundles, so that
 * the global `fetch()` can send through it (see {@link createDispatcherFetch})
 * as well as `request()` and `stream()`.
 *
 * Major versions of undici are not guaranteed to be compatible: undici 8, for
 * one, no longer accepts the handlers that Node.js 22's `fetch()` passes to a
 * dispatcher. Each piece of the agent (its pools, its interceptors) must
 * therefore come from that same major, or be translated to it.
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
  lookup: lookupInput = useSystemDnsLookup
    ? (systemLookup ??= createLimitedLookup())
    : undefined,
  checkUrl,
  limiter: limiterOptions,
}: SafeDispatcherOptions = {}): Dispatcher {
  const lookupLocal = !allowPrivateIps
    ? createUnicastLookup({ lookup: lookupInput })
    : undefined
  const lookup: LookupFunction | undefined = lookupLocal ?? lookupInput

  // @NOTE the local lookup ideally needs to be "destroyed" whenever the agent
  // itself is destroyed. However, since all that happens is the cancellation
  // of pending lookups,

  const agentOptions = {
    allowH2,
    // undici takes 0, not `Infinity`, for no limit.
    headersTimeout: headersTimeout === Infinity ? 0 : headersTimeout,
    bodyTimeout: bodyTimeout === Infinity ? 0 : bodyTimeout,
    // undici takes -1, not `Infinity`, for no limit.
    maxResponseSize: maxResponseSize === Infinity ? -1 : maxResponseSize,
    connect: { lookup },
  }

  // @NOTE we parse here instead of top-level to allow version mocking in tests.
  const bundledUndiciVersion = parseVersion(process.versions.undici)

  // @NOTE Because we use the returned agent as "dispatcher" for fetch (we could
  // also setGlobalDispatcher with it), and because, per it's documentation, the
  // dispatcher interface may change between major versions, we must select the
  // agent that matches the bundled undici version exactly. We could make this
  // optional.
  const agent =
    bundledUndiciVersion?.[0] === 6
      ? new Undici6Agent(agentOptions)
      : bundledUndiciVersion?.[0] === 7
        ? new Undici7Agent(agentOptions)
        : bundledUndiciVersion?.[0] === 8
          ? new Undici8Agent(agentOptions)
          : undefined

  if (!bundledUndiciVersion || !agent) {
    throw new Error(
      'This version of @atproto-labs/fetch-node does not support your version of undici. Please upgrade @atproto-labs/fetch-node, and use a version of NodeJS that uses undici 6, 7, or 8 internally.',
    )
  }

  const limiter: DispatchInterceptor | undefined = limiterOptions
    ? limiterInterceptor(limiterOptions)
    : undefined

  const timeout: DispatchInterceptor | undefined =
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

  if (interceptors.length === 0) {
    // @ts-expect-error Undici 6 types method as HttpMethod
    return agent
  }

  // @NOTE Feature-detected rather than gated on a version number: `compose()`
  // landed partway through the undici 6.x line, and guessing the exact
  // release would risk either rejecting a capable runtime or, worse, silently
  // skipping the interceptors on an incapable one. Fail loudly instead.
  if (!isFunction(agent.compose)) {
    throw new Error(
      `The undici version bundled with this NodeJS release (${process.versions.undici}) does not support dispatcher interceptors. Please upgrade NodeJS.`,
    )
  }

  // @ts-expect-error Undici agents from different versions are not compatible
  // with each other
  return agent.compose(
    // undici 6 uses an older handler API on both sides of an interceptor. The
    // url check passes the handler on as it is, and needs no translation.
    agent instanceof Undici6Agent
      ? interceptors.map(legacyInterceptor)
      : interceptors,
  )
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
): DispatchInterceptor | undefined {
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
