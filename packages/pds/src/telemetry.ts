import { AwsInstrumentation } from '@opentelemetry/instrumentation-aws-sdk'
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis'
import pkg from '@atproto/pds/package.json' with { type: 'json' }
import { setup } from '@atproto-labs/opentelemetry-node'
import { BetterSqlite3Instrumentation } from '@atproto-labs/opentelemetry-node/better-sqlite3-plugin'
import { ProxyInstrumentation } from './proxy-instrumentation.js'

await setup(() => ({
  name: pkg.name,
  version: pkg.version,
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
    [env.PDS_BSKY_CHAT_DID, 'bsky_chat'],
    [env.PDS_MOD_SERVICE_DID, 'atproto_labeler'],
    [env.PDS_REPORT_SERVICE_DID, 'atproto_labeler'],
  ]) {
    if (did) yield `${did}#${serviceId}`
  }
}

function parseList(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}
