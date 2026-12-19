import { AwsInstrumentation } from '@opentelemetry/instrumentation-aws-sdk'
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis'
import pkg from '@atproto/pds/package.json' with { type: 'json' }
import { setup } from '@atproto-labs/opentelemetry-node'
import { BetterSqlite3Instrumentation } from '@atproto-labs/opentelemetry-node/better-sqlite3-plugin'
import { ProxyInstrumentation } from './proxy-instrumentation.js'

await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  httpClientAddressAllowlist: getHttpClientAddressAllowlist(),
  instrumentations: [
    new AwsInstrumentation(),
    new IORedisInstrumentation(),
    new BetterSqlite3Instrumentation(),
    new ProxyInstrumentation({ knownProxies: new Set(getKnownProxies()) }),
  ],
}))

/**
 * The upstream services reported as is on the proxy metrics: those listed in
 * `PDS_OTEL_XRPC_KNOWN_PROXIES`, and the configured ones.
 */
export function* getKnownProxies(
  env = process.env,
): Generator<string, void, unknown> {
  yield* parseList(env.PDS_OTEL_XRPC_KNOWN_PROXIES)
  // The configured services, with the service ids the PDS proxies to them with
  // (see defaultService() in pipethrough.ts)
  for (const [did, serviceId] of [
    [env.PDS_BSKY_APP_VIEW_DID, 'bsky_appview'],
    [env.PDS_MOD_SERVICE_DID, 'atproto_labeler'],
    [env.PDS_REPORT_SERVICE_DID, 'atproto_labeler'],
  ]) {
    if (did) yield `${did}#${serviceId}`
  }
}

export function getHttpClientAddressAllowlist(env = process.env): Set<string> {
  const addresses = new Set(parseList(env.PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST))
  for (const url of [
    env.PDS_BSKY_APP_VIEW_URL,
    env.PDS_MOD_SERVICE_URL,
    env.PDS_REPORT_SERVICE_URL,
    env.PDS_ENTRYWAY_URL,
    env.PDS_ENTRYWAY_API_URL,
    // Same default as the PDS config
    env.PDS_DID_PLC_URL ?? 'https://plc.directory',
    ...parseList(env.PDS_CRAWLERS),
  ]) {
    const host = parseHostname(url)
    if (host) addresses.add(host)
  }
  const s3Host = parseHostname(env.PDS_BLOBSTORE_S3_ENDPOINT)
  if (s3Host) {
    // Virtual-hosted-style requests go to "<bucket>.<endpoint host>"
    addresses.add(s3Host)
    addresses.add(`.${s3Host}`)
  } else if (env.PDS_BLOBSTORE_S3_BUCKET) {
    // Without an endpoint, the AWS SDK uses AWS's own (e.g.
    // "<bucket>.s3.<region>.amazonaws.com")
    addresses.add('.amazonaws.com')
  }

  return addresses
}

function parseList(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseHostname(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname || undefined
  } catch {
    return undefined
  }
}
