import { envBool, envInt, envList, envStr } from '@atproto/common'

export function readEnv() {
  return {
    // service
    port: envInt('PDS_PORT'),
    hostname: envStr('PDS_HOSTNAME'),
    serviceDid: envStr('PDS_SERVICE_DID'),
    serviceName: envStr('PDS_SERVICE_NAME'),
    version: envStr('PDS_VERSION'),
    homeUrl: envStr('PDS_HOME_URL'),
    logoUrl: envStr('PDS_LOGO_URL'),
    privacyPolicyUrl: envStr('PDS_PRIVACY_POLICY_URL'),
    supportUrl: envStr('PDS_SUPPORT_URL'),
    termsOfServiceUrl: envStr('PDS_TERMS_OF_SERVICE_URL'),
    contactEmailAddress: envStr('PDS_CONTACT_EMAIL_ADDRESS'),
    acceptingImports: envBool('PDS_ACCEPTING_REPO_IMPORTS'),
    maxImportSize: envInt('PDS_MAX_REPO_IMPORT_SIZE'),
    blobUploadLimit: envInt('PDS_BLOB_UPLOAD_LIMIT'),
    devMode: envBool('PDS_DEV_MODE'),
    trustedProxies: envStr('PDS_TRUSTED_PROXIES')
      ?.split(',')
      .map((addr) => addr.trim()),

    // hCaptcha
    hcaptchaSiteKey: envStr('PDS_HCAPTCHA_SITE_KEY'),
    hcaptchaSecretKey: envStr('PDS_HCAPTCHA_SECRET_KEY'),
    hcaptchaTokenSalt: envStr('PDS_HCAPTCHA_TOKEN_SALT'),

    // OAuth
    trustedOAuthClients: envList('PDS_OAUTH_TRUSTED_CLIENTS'),

    // branding
    primaryColor: envStr('PDS_PRIMARY_COLOR'),
    errorColor: envStr('PDS_ERROR_COLOR'),
    warningColor: envStr('PDS_WARNING_COLOR'),
    infoColor: envStr('PDS_INFO_COLOR'),
    successColor: envStr('PDS_SUCCESS_COLOR'),

    backgroundLightUrl: envStr('PDS_BACKGROUND_LIGHT_URL'),
    backgroundDarkUrl: envStr('PDS_BACKGROUND_DARK_URL'),

    // database
    dataDirectory: envStr('PDS_DATA_DIRECTORY'),
    disableWalAutoCheckpoint: envBool('PDS_SQLITE_DISABLE_WAL_AUTO_CHECKPOINT'),
    synchronousFull: envBool('PDS_SQLITE_SYNCHRONOUS_FULL'),
    accountDbLocation: envStr('PDS_ACCOUNT_DB_LOCATION'),
    sequencerDbLocation: envStr('PDS_SEQUENCER_DB_LOCATION'),
    didCacheDbLocation: envStr('PDS_DID_CACHE_DB_LOCATION'),

    // actor store
    actorStoreDirectory: envStr('PDS_ACTOR_STORE_DIRECTORY'),
    actorStoreCacheSize: envInt('PDS_ACTOR_STORE_CACHE_SIZE'),

    // blobstore: one required
    // s3
    blobstoreS3Bucket: envStr('PDS_BLOBSTORE_S3_BUCKET'),
    blobstoreS3Region: envStr('PDS_BLOBSTORE_S3_REGION'),
    blobstoreS3Endpoint: envStr('PDS_BLOBSTORE_S3_ENDPOINT'),
    blobstoreS3ForcePathStyle: envBool('PDS_BLOBSTORE_S3_FORCE_PATH_STYLE'),
    blobstoreS3AccessKeyId: envStr('PDS_BLOBSTORE_S3_ACCESS_KEY_ID'),
    blobstoreS3SecretAccessKey: envStr('PDS_BLOBSTORE_S3_SECRET_ACCESS_KEY'),
    blobstoreS3UploadTimeoutMs: envInt('PDS_BLOBSTORE_S3_UPLOAD_TIMEOUT_MS'),
    blobstoreS3RequestTimeoutMs: envInt('PDS_BLOBSTORE_S3_REQUEST_TIMEOUT_MS'),
    blobstoreS3PresignedDownloads: envBool(
      'PDS_BLOBSTORE_S3_PRESIGNED_DOWNLOADS',
    ),
    // disk
    blobstoreDiskLocation: envStr('PDS_BLOBSTORE_DISK_LOCATION'),
    blobstoreDiskTmpLocation: envStr('PDS_BLOBSTORE_DISK_TMP_LOCATION'),

    // identity
    didPlcUrl: envStr('PDS_DID_PLC_URL'),
    didCacheStaleTTL: envInt('PDS_DID_CACHE_STALE_TTL'),
    didCacheMaxTTL: envInt('PDS_DID_CACHE_MAX_TTL'),
    resolverTimeout: envInt('PDS_ID_RESOLVER_TIMEOUT'),
    recoveryDidKey: envStr('PDS_RECOVERY_DID_KEY'),
    serviceHandleDomains: envList('PDS_SERVICE_HANDLE_DOMAINS'), // public hostname by default
    handleBackupNameservers: envList('PDS_HANDLE_BACKUP_NAMESERVERS'),
    enableDidDocWithSession: envBool('PDS_ENABLE_DID_DOC_WITH_SESSION'),

    // entryway
    entrywayUrl: envStr('PDS_ENTRYWAY_URL'),
    entrywayApiUrl: envStr('PDS_ENTRYWAY_API_URL'),
    entrywayDid: envStr('PDS_ENTRYWAY_DID'),
    entrywayJwtVerifyKeyK256PublicKeyHex: envStr(
      'PDS_ENTRYWAY_JWT_VERIFY_KEY_K256_PUBLIC_KEY_HEX',
    ),
    entrywayPlcRotationKey: envStr('PDS_ENTRYWAY_PLC_ROTATION_KEY'),
    entrywayRequireServiceAuth: envBool('PDS_ENTRYWAY_REQUIRE_SERVICE_AUTH'),

    // invites
    inviteRequired: envBool('PDS_INVITE_REQUIRED'),
    inviteInterval: envInt('PDS_INVITE_INTERVAL'),
    inviteEpoch: envInt('PDS_INVITE_EPOCH'),

    // email
    emailSmtpUrl: envStr('PDS_EMAIL_SMTP_URL'),
    emailFromAddress: envStr('PDS_EMAIL_FROM_ADDRESS'),
    emailDisableConfirmationLink: envBool(
      'PDS_EMAIL_DISABLE_CONFIRMATION_LINK',
    ),
    moderationEmailSmtpUrl: envStr('PDS_MODERATION_EMAIL_SMTP_URL'),
    moderationEmailAddress: envStr('PDS_MODERATION_EMAIL_ADDRESS'),

    // subscription
    maxSubscriptionBuffer: envInt('PDS_MAX_SUBSCRIPTION_BUFFER'),
    repoBackfillLimitMs: envInt('PDS_REPO_BACKFILL_LIMIT_MS'),

    // appview
    bskyAppViewUrl: envStr('PDS_BSKY_APP_VIEW_URL'),
    bskyAppViewDid: envStr('PDS_BSKY_APP_VIEW_DID'),
    bskyAppViewCdnUrlPattern: envStr('PDS_BSKY_APP_VIEW_CDN_URL_PATTERN'),
    // @NOTE rate and concurrency limits are off by default (0). When enabled,
    // requests can queue up to 1500 deep for up to 5000 ms; see BksyAppViewConfig.
    bskyAppViewMaxRequestsPerSecond: envInt(
      'PDS_BSKY_APP_VIEW_MAX_REQUESTS_PER_SECOND',
    ),
    bskyAppViewMaxConcurrentRequests: envInt(
      'PDS_BSKY_APP_VIEW_MAX_CONCURRENT_REQUESTS',
    ),
    bskyAppViewMaxQueuedRequests: envInt(
      'PDS_BSKY_APP_VIEW_MAX_QUEUED_REQUESTS',
    ),
    bskyAppViewMaxQueueMs: envInt('PDS_BSKY_APP_VIEW_MAX_QUEUE_MS'),

    // chat
    bskyChatUrl: envStr('PDS_BSKY_CHAT_URL'),
    bskyChatDid: envStr('PDS_BSKY_CHAT_DID'),

    // mod service
    modServiceUrl: envStr('PDS_MOD_SERVICE_URL'),
    modServiceDid: envStr('PDS_MOD_SERVICE_DID'),

    // report service
    reportServiceUrl: envStr('PDS_REPORT_SERVICE_URL'),
    reportServiceDid: envStr('PDS_REPORT_SERVICE_DID'),

    // rate limits
    rateLimitsEnabled: envBool('PDS_RATE_LIMITS_ENABLED'),
    rateLimitBypassKey: envStr('PDS_RATE_LIMIT_BYPASS_KEY'),
    rateLimitBypassIps: envList('PDS_RATE_LIMIT_BYPASS_IPS'),
    disableIpRateLimits: envBool('PDS_DISABLE_IP_RATE_LIMITS'),

    // redis
    redisScratchAddress: envStr('PDS_REDIS_SCRATCH_ADDRESS'),
    redisScratchPassword: envStr('PDS_REDIS_SCRATCH_PASSWORD'),

    // crawlers
    crawlers: envList('PDS_CRAWLERS'),

    // secrets
    dpopSecret: envStr('PDS_DPOP_SECRET'),
    jwtSecret: envStr('PDS_JWT_SECRET'),
    adminPassword: envStr('PDS_ADMIN_PASSWORD'),
    entrywayAdminToken: envStr('PDS_ENTRYWAY_ADMIN_TOKEN'),

    // kms
    plcRotationKeyKmsKeyId: envStr('PDS_PLC_ROTATION_KEY_KMS_KEY_ID'),
    // memory
    plcRotationKeyK256PrivateKeyHex: envStr(
      'PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX',
    ),

    // user provided url http requests
    disableSsrfProtection: envBool('PDS_DISABLE_SSRF_PROTECTION'),
    useSystemDnsLookup: envBool('PDS_USE_SYSTEM_DNS_LOOKUP'),

    // fetch
    fetchMaxResponseSize: envInt('PDS_FETCH_MAX_RESPONSE_SIZE'),

    // proxy
    proxyAllowHTTP2: envBool('PDS_PROXY_ALLOW_HTTP2'),
    proxyHeadersTimeout: envInt('PDS_PROXY_HEADERS_TIMEOUT'),
    proxyBodyTimeout: envInt('PDS_PROXY_BODY_TIMEOUT'),
    proxyRequestTimeout: envInt('PDS_PROXY_REQUEST_TIMEOUT'),
    proxyTimeout: envInt('PDS_PROXY_TIMEOUT'),
    proxyMaxResponseSize: envInt('PDS_PROXY_MAX_RESPONSE_SIZE'),
    proxyPreferCompressed: envBool('PDS_PROXY_PREFER_COMPRESSED'),

    // lexicon resolution
    lexiconDidAuthority: envStr('PDS_LEXICON_AUTHORITY_DID'),

    // spaces migration
    spacesMigration: envStr('PDS_SPACES_MIGRATION'),
    spacesMigrationPublishIntervalMs: envInt(
      'PDS_SPACES_MIGRATION_PUBLISH_INTERVAL_MS',
    ),
    spacesMigrationJitterWindowMs: envInt(
      'PDS_SPACES_MIGRATION_JITTER_WINDOW_MS',
    ),
    spacesMigrationSweepIntervalMs: envInt(
      'PDS_SPACES_MIGRATION_SWEEP_INTERVAL_MS',
    ),
  }
}

export type ServerEnvironment = Partial<ReturnType<typeof readEnv>>
