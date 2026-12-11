# @atproto-labs/opentelemetry-node

OpenTelemetry bootstrap for atproto Node.js services.

This package wires up the OpenTelemetry Node SDK from the conventional `OTEL_*`
environment variables, so a service only has to supply its identity and the list
of instrumentations it wants.

Telemetry is **opt-in via the exporter endpoint**: the SDK stays disabled until an
OTLP endpoint is configured (`OTEL_EXPORTER_OTLP_ENDPOINT` or a signal-specific
variant). `OTEL_SDK_DISABLED` remains a kill switch.

## Configuration

Everything beyond the service identity and instrumentation list is driven by the
conventional `OTEL_*` environment variables. See the OpenTelemetry docs for the
full set:

- [General SDK configuration](https://opentelemetry.io/docs/languages/sdk-configuration/general/)
- [OTLP exporter configuration](https://opentelemetry.io/docs/languages/sdk-configuration/otlp-exporter/)

## Usage

Load it before any instrumented module — typically through Node's `--import` flag:

```ts
import { setup } from '@atproto-labs/opentelemetry-node'
import { ATTR_DEPLOYMENT_ENVIRONMENT_NAME } from '@atproto-labs/opentelemetry-node/conventions'
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis'
import pkg from './package.json' with { type: 'json' }

await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  // Optional: override or extend the default resource attributes.
  defaultResourceAttributes: { [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: 'staging' },
  // Service-specific instrumentations. The instrumentations common to atproto
  // services are always registered in addition to these.
  instrumentations: [new IORedisInstrumentation()],
}))
```

`setup()` takes a thunk so nothing is constructed when telemetry is disabled: the
options — and therefore the instrumentations — are only built once an OTLP endpoint
is configured.

### XRPC routes on metrics

For XRPC requests, the `http.route` attribute of the HTTP server duration
metric is the method the request was routed to: `/xrpc/<nsid>`, as
`@atproto/xrpc-server` registers a route for each method. Requests that were
not routed to a method (served by the catchall, or by no route at all) get
`/xrpc/{unknown}`, and CORS preflights `/xrpc/{preflight}`. The methods a
service registers keep the attribute low-cardinality, whatever NSIDs clients
make up. Spans are still named after the requested NSID.

### XRPC server metrics

The `XrpcInstrumentation` (one of the instrumentations `setup()` always
registers) records how long XRPC requests take to start their response, by
whether they ask to be proxied to another service. How a service answers a
request (e.g. by calling other services) is left to traces. `xrpcMetrics`
configures the proxies reported on them, and `xrpcMetrics: false` drops these
metrics.

```ts
await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  xrpcMetrics: {
    // The known `atproto-proxy` header values. Requests proxied anywhere else
    // are reported as "unknown".
    knownProxies: ['did:web:api.bsky.app#bsky_appview'],
  },
  // Optional: keep these `server.address` values on the HTTP client metric
  // and report any other as `_OTHER`. A leading dot matches subdomains.
  httpClientAddressAllowlist: ['.bsky.app', 'plc.directory'],
}))
```

| Metric                         | Type          | Attributes                                                                       |
| ------------------------------ | ------------- | -------------------------------------------------------------------------------- |
| `xrpc.server.time_to_headers`  | histogram (s) | `xrpc.proxied`, `xrpc.proxy`, `xrpc.input`, `xrpc.output`, `error.type` (5xx)    |
| `xrpc.server.response.aborted` | counter       | `xrpc.proxied`, `xrpc.proxy`, `xrpc.output`, `xrpc.abort.phase`, `xrpc.abort.by` |

- `time_to_headers` runs from the start of the request to its response
  headers, or to its closing when it had none (e.g. the client gave up first).
  A response that waits on a slow upstream service until that service times
  out is counted with the time it took to fail: with a 30s upstream timeout,
  those land in the `+Inf` bucket.
- `xrpc.proxied` is `true` for requests with an `atproto-proxy` header
  (whether the `@atproto/xrpc-server` catchall or a method serves them).
- `xrpc.proxy` is only set on proxied requests: their `atproto-proxy` header
  (`did:...#<id>`) if it is one of `knownProxies`, or `unknown`. Clients can
  send any value, so no other is ever reported.
- XRPC spans have the same `xrpc.proxied`, `xrpc.proxy` as sent (whatever its
  value), and the requested method (`xrpc.method`).
- `xrpc.input` (`none`, `buffered`, `stream`) and `xrpc.output` (`empty`,
  `buffered`, `stream`, `redirect`, `error`) describe how the request and the
  response bodies are handled.
- `xrpc.abort.phase` (`before_headers`, `during_body`) and `xrpc.abort.by`
  (`client`, `server`) describe a response closed before being fully sent. It
  is the server's when the server destroyed it with an error (e.g. the stream
  its body was piped from, such as an upstream response, failed) before the
  client left.
- Each `xrpc.server.*` metric is limited to 1000 attribute sets per process.

#### Supported versions

- `@atproto/xrpc-server` `>=0.10.15 <1`, for the inputs and outputs of its
  methods, and from the version that serves its catchall as the `/xrpc/:nsid`
  route, for those of the requests it serves.

Instrumentations you supply must be built on the same
`@opentelemetry/instrumentation` as this package, or ESM imports of the modules
they target can't be instrumented: `setup()` then rejects with an
`InstrumentationMismatchError`, failing the service start. For `better-sqlite3`, use the
`BetterSqlite3Instrumentation` exposed by the
`@atproto-labs/opentelemetry-node/better-sqlite3-plugin` entrypoint: a port of
[`opentelemetry-plugin-better-sqlite3`](https://github.com/sjinks/opentelemetry-plugin-better-sqlite3)
that satisfies this requirement.

The `@atproto-labs/opentelemetry-node/conventions` entrypoint re-exports
`@opentelemetry/semantic-conventions` plus the atproto-specific constants: the
XRPC attribute keys (`ATTR_XRPC_METHOD`, `ATTR_XRPC_PROXIED`,
`ATTR_XRPC_PROXY`), the bsync stash attribute keys (`ATTR_BSYNC_NAMESPACE`,
`ATTR_BSYNC_OPERATION`), and `RPC_CALL_DURATION_BUCKETS`. The
`@atproto-labs/opentelemetry-node/util` entrypoint exposes
`statusCodeToString()`, which renders a Connect status as the snake_case string
`rpc.response.status_code` expects.

Both sides of an RPC need to agree on these, so they live here rather than in
either service — otherwise the caller and the callee end up depending on each
other just to label a metric.

## License

This project is dual-licensed under MIT and Apache 2.0 terms:

- MIT license ([LICENSE-MIT.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-MIT.txt) or http://opensource.org/licenses/MIT)
- Apache License, Version 2.0, ([LICENSE-APACHE.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-APACHE.txt) or http://www.apache.org/licenses/LICENSE-2.0)

Downstream projects and end users may chose either license individually, or both together, at their discretion. The motivation for this dual-licensing is the additional software patent assurance provided by Apache 2.0.

Bluesky Social PBC has committed to a software patent non-aggression pledge. For details see [the original announcement](https://bsky.social/about/blog/10-01-2025-patent-pledge).
