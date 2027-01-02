import assert from 'node:assert'
import path from 'node:path'
import { DAY, HOUR, SECOND } from '@atproto/common'
import type {
  BrandingConfig,
  HcaptchaConfig,
} from '@atproto/oauth-provider/provider'
import { type DidString, ensureValidDid, isValidDid } from '@atproto/syntax'
import pkg from '../../package.json' with { type: 'json' }
import type { ServerEnvironment } from './env.js'

export type { BrandingConfig }

// off-config but still from env:
// logging: LOG_LEVEL, LOG_SYSTEMS, LOG_ENABLED, LOG_DESTINATION

export const envToCfg = (env: ServerEnvironment): ServerConfig => {
  const port = env.port ?? 2583
  const hostname = env.hostname ?? 'localhost'
  const publicUrl =
    hostname === 'localhost'
      ? `http://localhost:${port}`
      : `https://${hostname}`
  const did = env.serviceDid ?? `did:web:${hostname}`

  if (!isValidDid(did)) {
    throw new Error(`Invalid service DID: ${did}`)
  }

  const serviceCfg: ServerConfig['service'] = {
    port,
    hostname,
    publicUrl,
    did,
    version: env.version || pkg.version,
    privacyPolicyUrl: env.privacyPolicyUrl,
    termsOfServiceUrl: env.termsOfServiceUrl,
    contactEmailAddress: env.contactEmailAddress,
    acceptingImports: env.acceptingImports ?? true,
    maxImportSize: env.maxImportSize,
    blobUploadLimit: env.blobUploadLimit ?? 5 * 1024 * 1024, // 5mb
    devMode: env.devMode ?? false,
    trustedProxies: env.trustedProxies,
  }

  const dbLoc = (name: string) => {
    return env.dataDirectory ? path.join(env.dataDirectory, name) : name
  }

  const disableWalAutoCheckpoint = env.disableWalAutoCheckpoint ?? false
  const synchronousFull = env.synchronousFull ?? false

  const dbCfg: ServerConfig['db'] = {
    accountDbLoc: env.accountDbLocation ?? dbLoc('account.sqlite'),
    sequencerDbLoc: env.sequencerDbLocation ?? dbLoc('sequencer.sqlite'),
    didCacheDbLoc: env.didCacheDbLocation ?? dbLoc('did_cache.sqlite'),
    disableWalAutoCheckpoint,
    synchronousFull,
  }

  const actorStoreCfg: ServerConfig['actorStore'] = {
    directory: env.actorStoreDirectory ?? dbLoc('actors'),
    cacheSize: env.actorStoreCacheSize ?? 100,
    disableWalAutoCheckpoint,
    synchronousFull,
  }

  let blobstoreCfg: ServerConfig['blobstore']
  if (env.blobstoreS3Bucket && env.blobstoreDiskLocation) {
    throw new Error('Cannot set both S3 and disk blobstore env vars')
  }
  if (env.blobstoreS3Bucket) {
    blobstoreCfg = {
      provider: 's3',
      bucket: env.blobstoreS3Bucket,
      uploadTimeoutMs: env.blobstoreS3UploadTimeoutMs || 20000,
      requestTimeoutMs: env.blobstoreS3RequestTimeoutMs,
      region: env.blobstoreS3Region,
      endpoint: env.blobstoreS3Endpoint,
      forcePathStyle: env.blobstoreS3ForcePathStyle,
      // @NOTE Disabled by default as this requires the S3 bucket to be properly
      // configured:
      // 1) no public access
      // 2) CORS allowing any origin and any request header (see README)
      presignedDownloads: env.blobstoreS3PresignedDownloads ?? false,
    }
    if (env.blobstoreS3AccessKeyId || env.blobstoreS3SecretAccessKey) {
      if (!env.blobstoreS3AccessKeyId || !env.blobstoreS3SecretAccessKey) {
        throw new Error(
          'Must specify both S3 access key id and secret access key blobstore env vars',
        )
      }
      blobstoreCfg.credentials = {
        accessKeyId: env.blobstoreS3AccessKeyId,
        secretAccessKey: env.blobstoreS3SecretAccessKey,
      }
    }
  } else if (env.blobstoreDiskLocation) {
    blobstoreCfg = {
      provider: 'disk',
      location: env.blobstoreDiskLocation,
      tempLocation: env.blobstoreDiskTmpLocation,
    }
  } else {
    throw new Error('Must configure either S3 or disk blobstore')
  }

  // @NOTE when behind an entryway, this should be configured to match the entryway's domains
  let serviceHandleDomains: string[]
  if (env.serviceHandleDomains && env.serviceHandleDomains.length > 0) {
    serviceHandleDomains = env.serviceHandleDomains
  } else {
    if (hostname === 'localhost') {
      serviceHandleDomains = ['.test']
    } else {
      serviceHandleDomains = [`.${hostname}`]
    }
  }
  const invalidDomain = serviceHandleDomains.find(
    (domain) => domain.length < 1 || !domain.startsWith('.'),
  )
  if (invalidDomain) {
    throw new Error(`Invalid handle domain: ${invalidDomain}`)
  }

  const identityCfg: ServerConfig['identity'] = {
    plcUrl: env.didPlcUrl ?? 'https://plc.directory',
    cacheMaxTTL: env.didCacheMaxTTL ?? DAY,
    cacheStaleTTL: env.didCacheStaleTTL ?? HOUR,
    resolverTimeout: env.resolverTimeout ?? 3 * SECOND,
    recoveryDidKey: env.recoveryDidKey ?? null,
    serviceHandleDomains,
    handleBackupNameservers: env.handleBackupNameservers,
    enableDidDocWithSession: !!env.enableDidDocWithSession,
  }

  let entrywayCfg: ServerConfig['entryway'] = null
  if (env.entrywayUrl) {
    assert(
      env.entrywayJwtVerifyKeyK256PublicKeyHex &&
        env.entrywayPlcRotationKey &&
        env.entrywayDid,
      'if entryway url is configured, must include all required entryway configuration',
    )
    entrywayCfg = {
      url: env.entrywayUrl,
      apiUrl: env.entrywayApiUrl ?? env.entrywayUrl,
      did: env.entrywayDid,
      jwtPublicKeyHex: env.entrywayJwtVerifyKeyK256PublicKeyHex,
      plcRotationKey: env.entrywayPlcRotationKey,
      requireServiceAuth: env.entrywayRequireServiceAuth ?? false,
    }
  }

  // default to being required if left undefined
  const invitesCfg: ServerConfig['invites'] =
    env.inviteRequired === false
      ? {
          required: false,
        }
      : {
          required: true,
          interval: env.inviteInterval ?? null,
          epoch: env.inviteEpoch ?? 0,
        }

  let emailCfg: ServerConfig['email']
  if (!env.emailFromAddress && !env.emailSmtpUrl) {
    emailCfg = null
  } else {
    if (!env.emailFromAddress || !env.emailSmtpUrl) {
      throw new Error(
        'Partial email config, must set both emailFromAddress and emailSmtpUrl',
      )
    }
    emailCfg = {
      smtpUrl: env.emailSmtpUrl,
      fromAddress: env.emailFromAddress,
      disableConfirmationLink: env.emailDisableConfirmationLink ?? false,
    }
  }

  let moderationEmailCfg: ServerConfig['moderationEmail']
  if (!env.moderationEmailAddress && !env.moderationEmailSmtpUrl) {
    moderationEmailCfg = null
  } else {
    if (!env.moderationEmailAddress || !env.moderationEmailSmtpUrl) {
      throw new Error(
        'Partial moderation email config, must set both emailFromAddress and emailSmtpUrl',
      )
    }
    moderationEmailCfg = {
      smtpUrl: env.moderationEmailSmtpUrl,
      fromAddress: env.moderationEmailAddress,
      disableConfirmationLink: false,
    }
  }

  const subscriptionCfg: ServerConfig['subscription'] = {
    maxBuffer: env.maxSubscriptionBuffer ?? 500,
    repoBackfillLimitMs: env.repoBackfillLimitMs ?? DAY,
  }

  let bskyAppViewCfg: ServerConfig['bskyAppView'] = null
  if (env.bskyAppViewUrl) {
    assert(
      env.bskyAppViewDid,
      'if bsky appview service url is configured, must configure its did as well.',
    )
    bskyAppViewCfg = {
      url: env.bskyAppViewUrl,
      did: env.bskyAppViewDid,
      cdnUrlPattern: env.bskyAppViewCdnUrlPattern,
      maxRequestsPerSecond: env.bskyAppViewMaxRequestsPerSecond ?? 0,
      maxConcurrentRequests: env.bskyAppViewMaxConcurrentRequests ?? 0,
      maxQueuedRequests: env.bskyAppViewMaxQueuedRequests ?? 1500,
      maxQueueMs: env.bskyAppViewMaxQueueMs ?? 5000,
    }
    assert(
      bskyAppViewCfg.maxRequestsPerSecond >= 0,
      'PDS_BSKY_APP_VIEW_MAX_REQUESTS_PER_SECOND must not be negative (0 means no limit).',
    )
    assert(
      bskyAppViewCfg.maxConcurrentRequests >= 0,
      'PDS_BSKY_APP_VIEW_MAX_CONCURRENT_REQUESTS must not be negative (0 means no limit).',
    )
    assert(
      bskyAppViewCfg.maxQueuedRequests >= 0,
      'PDS_BSKY_APP_VIEW_MAX_QUEUED_REQUESTS must not be negative.',
    )
    assert(
      bskyAppViewCfg.maxQueueMs >= 0,
      'PDS_BSKY_APP_VIEW_MAX_QUEUE_MS must not be negative (0 means never wait).',
    )
  }

  let bskyChatCfg: ServerConfig['bskyChat'] = null
  if (env.bskyChatUrl) {
    assert(
      env.bskyChatDid,
      'if bsky chat service url is configured, must configure its did as well.',
    )
    bskyChatCfg = {
      url: env.bskyChatUrl,
      did: env.bskyChatDid,
    }
  }

  let modServiceCfg: ServerConfig['modService'] = null
  if (env.modServiceUrl) {
    assert(
      env.modServiceDid,
      'if mod service url is configured, must configure its did as well.',
    )
    modServiceCfg = {
      url: env.modServiceUrl,
      did: env.modServiceDid,
    }
  }

  let reportServiceCfg: ServerConfig['reportService'] = null
  if (env.reportServiceUrl) {
    assert(
      env.reportServiceDid,
      'if report service url is configured, must configure its did as well.',
    )
    reportServiceCfg = {
      url: env.reportServiceUrl,
      did: env.reportServiceDid,
    }
  }

  // if there's a mod service, default report service into it
  if (modServiceCfg && !reportServiceCfg) {
    reportServiceCfg = modServiceCfg
  }

  const redisCfg: ServerConfig['redis'] = env.redisScratchAddress
    ? {
        address: env.redisScratchAddress,
        password: env.redisScratchPassword,
      }
    : null

  const rateLimitsCfg: ServerConfig['rateLimits'] = env.rateLimitsEnabled
    ? {
        enabled: true,
        bypassKey: env.rateLimitBypassKey,
        bypassIps: env.rateLimitBypassIps?.map((ipOrCidr) =>
          ipOrCidr.split('/')[0]?.trim(),
        ),
        disableIpLimits: env.disableIpRateLimits,
      }
    : { enabled: false }

  const crawlersCfg: ServerConfig['crawlers'] = env.crawlers ?? []

  const fetchCfg: ServerConfig['fetch'] = {
    disableSsrfProtection: env.disableSsrfProtection ?? env.devMode ?? false,
    useSystemDnsLookup: env.useSystemDnsLookup ?? false,
    maxResponseSize: env.fetchMaxResponseSize ?? 512 * 1024, // 512kb
  }

  const proxyCfg: ServerConfig['proxy'] = {
    disableSsrfProtection: env.disableSsrfProtection ?? env.devMode ?? false,
    useSystemDnsLookup: env.useSystemDnsLookup ?? false,
    allowHTTP2: env.proxyAllowHTTP2 ?? false,
    headersTimeout: env.proxyHeadersTimeout ?? 10e3,
    bodyTimeout: env.proxyBodyTimeout ?? 30e3,
    // It also bounds the wait for the response headers, so it never cuts one
    // shorter than a headersTimeout that sets a bound. With no headersTimeout,
    // it stays bounded, so that a client that writes its request body slowly
    // cannot hold a limiter slot for good.
    requestTimeout:
      env.proxyRequestTimeout ?? Math.max(30e3, env.proxyHeadersTimeout ?? 0),
    timeout: env.proxyTimeout ?? 60e3,
    maxResponseSize: env.proxyMaxResponseSize ?? 10 * 1024 * 1024, // 10mb
    preferCompressed: env.proxyPreferCompressed ?? false,
  }
  assert(
    proxyCfg.headersTimeout >= 0,
    'PDS_PROXY_HEADERS_TIMEOUT must not be negative (0 means no timeout).',
  )
  assert(
    proxyCfg.bodyTimeout >= 0,
    'PDS_PROXY_BODY_TIMEOUT must not be negative (0 means no timeout).',
  )
  assert(
    proxyCfg.requestTimeout >= 0,
    'PDS_PROXY_REQUEST_TIMEOUT must not be negative (0 means no timeout).',
  )
  assert(
    proxyCfg.timeout >= 0,
    'PDS_PROXY_TIMEOUT must not be negative (0 means no timeout).',
  )
  // AbortSignal.timeout() fires at once above the longest setTimeout delay.
  assert(
    proxyCfg.timeout <= 2 ** 31 - 1,
    `PDS_PROXY_TIMEOUT must be at most ${2 ** 31 - 1} (0 means no timeout).`,
  )

  const brandingCfg = {
    name: env.serviceName ?? `${hostname} PDS`,
    logo: env.logoUrl,
    colors: {
      primary: env.primaryColor,

      error: env.errorColor,
      warning: env.warningColor,
      info: env.infoColor,
      success: env.successColor,
    },
    background: {
      light: env.backgroundLightUrl,
      dark: env.backgroundDarkUrl,
    },
    links: [
      {
        title: { en: 'Home', fr: 'Accueil' },
        href: env.homeUrl,
        rel: 'canonical' as const, // Prevents login page from being indexed
      },
      {
        title: { en: 'Terms of Service' },
        href: env.termsOfServiceUrl,
        rel: 'terms-of-service' as const,
      },
      {
        title: { en: 'Privacy Policy' },
        href: env.privacyPolicyUrl,
        rel: 'privacy-policy' as const,
      },
      {
        title: { en: 'Support' },
        href: env.supportUrl,
        rel: 'help' as const,
      },
    ].filter(
      <T extends { href?: string }>(f: T): f is T & { href: string } =>
        f.href != null && f.href !== '',
    ),
  }

  const oauthCfg: ServerConfig['oauth'] = entrywayCfg
    ? {
        issuer: entrywayCfg.url,
        provider: undefined,
      }
    : {
        issuer: serviceCfg.publicUrl,
        provider: {
          hcaptcha:
            env.hcaptchaSiteKey &&
            env.hcaptchaSecretKey &&
            env.hcaptchaTokenSalt
              ? {
                  siteKey: env.hcaptchaSiteKey,
                  secretKey: env.hcaptchaSecretKey,
                  tokenSalt: env.hcaptchaTokenSalt,
                }
              : undefined,
          branding: brandingCfg,
          trustedClients: env.trustedOAuthClients,
        },
      }

  const lexiconCfg: LexiconResolverConfig = {}

  if (env.lexiconDidAuthority != null) {
    ensureValidDid(env.lexiconDidAuthority)
    lexiconCfg.didAuthority = env.lexiconDidAuthority
  }

  const spacesMigrationState = env.spacesMigration ?? 'enabled'
  if (!isSpacesMigrationState(spacesMigrationState)) {
    throw new Error(
      `PDS_SPACES_MIGRATION must be one of ${SPACES_MIGRATION_STATES.join(', ')}, got "${spacesMigrationState}"`,
    )
  }
  const spacesMigrationCfg: ServerConfig['spacesMigration'] = {
    state: spacesMigrationState,
    publishIntervalMs: env.spacesMigrationPublishIntervalMs ?? 4_500,
    jitterWindowMs: env.spacesMigrationJitterWindowMs ?? DAY,
    sweepIntervalMs: env.spacesMigrationSweepIntervalMs ?? 25,
  }

  return {
    service: serviceCfg,
    db: dbCfg,
    actorStore: actorStoreCfg,
    blobstore: blobstoreCfg,
    identity: identityCfg,
    entryway: entrywayCfg,
    invites: invitesCfg,
    email: emailCfg,
    moderationEmail: moderationEmailCfg,
    subscription: subscriptionCfg,
    bskyAppView: bskyAppViewCfg,
    bskyChat: bskyChatCfg,
    modService: modServiceCfg,
    reportService: reportServiceCfg,
    redis: redisCfg,
    rateLimits: rateLimitsCfg,
    crawlers: crawlersCfg,
    fetch: fetchCfg,
    lexicon: lexiconCfg,
    proxy: proxyCfg,
    branding: brandingCfg,
    oauth: oauthCfg,
    spacesMigration: spacesMigrationCfg,
  }
}

export type ServerConfig = {
  service: ServiceConfig
  db: DatabaseConfig
  actorStore: ActorStoreConfig
  blobstore: S3BlobstoreConfig | DiskBlobstoreConfig
  identity: IdentityConfig
  entryway: EntrywayConfig | null
  invites: InvitesConfig
  email: EmailConfig | null
  moderationEmail: EmailConfig | null
  subscription: SubscriptionConfig
  bskyAppView: BksyAppViewConfig | null
  bskyChat: BskyChatConfig | null
  modService: ModServiceConfig | null
  reportService: ReportServiceConfig | null
  redis: RedisScratchConfig | null
  rateLimits: RateLimitsConfig
  crawlers: string[]
  fetch: FetchConfig
  proxy: ProxyConfig
  branding: BrandingConfig
  oauth: OAuthConfig
  lexicon: LexiconResolverConfig
  spacesMigration: SpacesMigrationConfig
}

export type ServiceConfig = {
  port: number
  hostname: string
  publicUrl: string
  did: DidString
  version: string
  privacyPolicyUrl?: string
  termsOfServiceUrl?: string
  acceptingImports: boolean
  maxImportSize?: number
  blobUploadLimit: number
  contactEmailAddress?: string
  devMode: boolean
  /**
   * The proxies trusted to report the client IP through `X-Forwarded-For`, as
   * IP addresses, CIDR ranges, or the `loopback`, `linklocal` and
   * `uniquelocal` presets (see Express's "trust proxy" setting). Defaults to
   * those three presets, plus the rate limit bypass IPs.
   */
  trustedProxies?: string[]
}

export type DatabaseConfig = {
  accountDbLoc: string
  sequencerDbLoc: string
  didCacheDbLoc: string
  disableWalAutoCheckpoint: boolean
  synchronousFull: boolean
}

export type ActorStoreConfig = {
  directory: string
  cacheSize: number
  disableWalAutoCheckpoint: boolean
  synchronousFull: boolean
}

export type S3BlobstoreConfig = {
  provider: 's3'
  bucket: string
  region?: string
  endpoint?: string
  forcePathStyle?: boolean
  uploadTimeoutMs?: number
  requestTimeoutMs?: number
  /** Whether `getBlob` redirects to presigned S3 download URLs. */
  presignedDownloads?: boolean
  credentials?: {
    accessKeyId: string
    secretAccessKey: string
  }
}

export type DiskBlobstoreConfig = {
  provider: 'disk'
  location: string
  tempLocation?: string
}

export type IdentityConfig = {
  plcUrl: string
  /**
   * Bounds each individual identity resolution attempt. Note that
   * `safeFetch`'s own 10s timeout acts as an upper backstop, so values above
   * 10s are effectively capped.
   */
  resolverTimeout: number
  cacheStaleTTL: number
  cacheMaxTTL: number
  recoveryDidKey: string | null
  serviceHandleDomains: string[]
  handleBackupNameservers?: string[]
  enableDidDocWithSession: boolean
}

export type EntrywayConfig = {
  /**
   * The entryway's public URL, which is also the OAuth issuer and the
   * authorization server this PDS advertises.
   */
  url: string
  /**
   * Where this PDS sends its own requests to the entryway. Defaults to
   * {@link url}; differs when those requests go through a local proxy, e.g.
   * one that adds mTLS.
   */
  apiUrl: string
  did: string
  jwtPublicKeyHex: string
  plcRotationKey: string
  requireServiceAuth: boolean
}

export type FetchConfig = {
  allowHTTP2?: boolean
  disableSsrfProtection: boolean
  /**
   * Resolve the hostnames of user provided urls with `dns.lookup` (e.g.
   * through `/etc/hosts`) instead of querying DNS through a `dns.Resolver`.
   * As each `dns.lookup` call holds a libuv threadpool thread until the
   * system resolver gives up, they run one at a time: a host whose nameservers
   * don't answer then delays the resolution of others rather than stall the
   * process. Ignored when {@link disableSsrfProtection} is set, as plain
   * `dns.lookup` is then used.
   */
  useSystemDnsLookup: boolean
  maxResponseSize: number
}

export type ProxyConfig = FetchConfig & {
  headersTimeout: number
  bodyTimeout: number
  /**
   * Maximum time, in milliseconds, to send a proxied request, its body
   * included, so that a client that writes its body slowly cannot keep the
   * request open (and its slot of an AppView limit). A request fails if its
   * response has not started this long after it was sent. `0` disables it.
   */
  requestTimeout: number
  /**
   * Maximum time, in milliseconds, for a whole request to a service that a DID
   * document names, response body included. Unlike {@link headersTimeout} and
   * {@link bodyTimeout}, no activity of the service extends it, so that a
   * service that drips its response cannot keep the request open. `0`
   * disables it. It does not apply to the configured AppView and chat
   * services.
   */
  timeout: number

  /**
   * When proxying requests that might get intercepted (for read-after-write) we
   * negotiate the encoding based on the client's preferences. We will however
   * use our own weights in order to be able to better control if the PDS will
   * need to perform content decoding. This settings allows to prefer compressed
   * content over uncompressed one.
   */
  preferCompressed: boolean
}

export type OAuthConfig = {
  issuer: string
  provider?: {
    hcaptcha?: HcaptchaConfig
    branding: BrandingConfig
    trustedClients?: string[]
  }
}

const SPACES_MIGRATION_STATES = ['disabled', 'enabled', 'complete'] as const

/**
 * - `enabled`: migration workers run.
 * - `disabled`: they are paused; everything else is as when enabled.
 * - `complete`: the operator says every account is migrated. Workers don't
 *   run, and code may assume every account's KEM key is published, as long
 *   as a wrong `complete` can only refuse requests, never corrupt data.
 */
export type SpacesMigrationState = (typeof SPACES_MIGRATION_STATES)[number]

const isSpacesMigrationState = (state: string): state is SpacesMigrationState =>
  (SPACES_MIGRATION_STATES as readonly string[]).includes(state)

export type SpacesMigrationConfig = {
  state: SpacesMigrationState
  /** The pause between publishing one account's KEM key and the next. */
  publishIntervalMs: number
  /** The window over which hosts spread the start of publishing. */
  jitterWindowMs: number
  /** The pause between sweeping one account's store and the next. */
  sweepIntervalMs: number
}

export type LexiconResolverConfig = {
  didAuthority?: `did:${string}:${string}`
}

export type InvitesConfig =
  | {
      required: true
      interval: number | null
      epoch: number
    }
  | {
      required: false
    }

export type EmailConfig = {
  smtpUrl: string
  fromAddress: string
  disableConfirmationLink: boolean
}

export type SubscriptionConfig = {
  maxBuffer: number
  repoBackfillLimitMs: number
}

export type RedisScratchConfig = {
  address: string
  password?: string
}

export type RateLimitsConfig =
  | {
      enabled: true
      bypassKey?: string
      bypassIps?: string[]
      /**
       * Drop the PDS's own per-IP rate limits, for when an upstream proxy
       * enforces them. Per-account rate limits still apply.
       */
      disableIpLimits?: boolean
    }
  | { enabled: false }

export type BksyAppViewConfig = {
  url: string
  did: string
  cdnUrlPattern?: string
  /**
   * Maximum requests per second to the configured AppView, per PDS process
   * (PDS_BSKY_APP_VIEW_MAX_REQUESTS_PER_SECOND). Defaults to 0 (no limit).
   * Requests over the limit wait in a bounded queue.
   */
  maxRequestsPerSecond: number
  /**
   * Maximum requests in flight to the configured AppView, per PDS process
   * (PDS_BSKY_APP_VIEW_MAX_CONCURRENT_REQUESTS). Defaults to 0 (no limit).
   * Requests over the cap wait in the same queue as requests over the rate.
   *
   * A slot is held until the response headers arrive.
   * PDS_PROXY_REQUEST_TIMEOUT bounds how long a client that writes its request
   * body slowly holds one.
   */
  maxConcurrentRequests: number
  /**
   * Most requests this PDS process holds waiting for the rate or the
   * concurrency cap (PDS_BSKY_APP_VIEW_MAX_QUEUED_REQUESTS). Default 1500.
   * 0 means no queue: a request that cannot be sent at once is answered 503.
   * The queue is bounded so that a surge is shed with 503 instead of growing
   * memory and client wait times without limit.
   */
  maxQueuedRequests: number
  /**
   * Longest time, in milliseconds, a request may wait in the queue before it
   * is sent (PDS_BSKY_APP_VIEW_MAX_QUEUE_MS); after that it is answered 503.
   * Defaults to 5000. 0 means never wait: a request that
   * cannot be sent at once is answered 503. Per PDS process, like the queue.
   *
   * This is separate from PDS_PROXY_HEADERS_TIMEOUT, which bounds the wait
   * for the AppView's response after the request has been sent.
   */
  maxQueueMs: number
}

export type BskyChatConfig = {
  url: string
  did: string
}

export type ModServiceConfig = {
  url: string
  did: string
}

export type ReportServiceConfig = {
  url: string
  did: string
}
