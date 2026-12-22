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

### XRPC routes and spans

For XRPC requests, the `http.route` of the HTTP server spans and duration
metric is the method the request was routed to: `/xrpc/<nsid>`, as
`@atproto/xrpc-server` registers a route for each method. Requests that were
not routed to a method (served by the catchall, CORS preflights, or served by
no route under `/xrpc/` at all) get `/xrpc/:nsid`, and health checks
`/xrpc/_health`. The methods a service registers keep the attribute
low-cardinality, whatever NSIDs clients make up. The HTTP instrumentation names
server spans after the route.

The XRPC attributes and spans come from instrumentations of the XRPC packages:

- the requests `@atproto/xrpc-server` handles (with its methods or its
  catchall) are instrumented from the diagnostics channels it publishes on.
  Their HTTP server span gets `xrpc.method` (the requested NSID), and
  `xrpc.phase` when they fail. Each step of their handling gets a span, the
  parent of the spans started while it runs: `xrpc.auth`, `xrpc.input`,
  `xrpc.rate_limit` and `xrpc.handler`. A step that fails gets the status the
  request is answered with as `error.type`, and only server errors (5xx) make
  it an error span;
- the XRPC calls made with `@atproto/xrpc` (e.g. the `Agent` of
  `@atproto/api`) or `@atproto/lex-rpc` (e.g. the `Client` of
  `@atproto/lex-client`) get a client span named after their method, the parent
  of their HTTP client span(s), with `xrpc.method`, and `error.type` (the XRPC
  error name) when it fails;
- the HTTP client spans of the requests that send an `atproto-proxy` header get
  it as `xrpc.proxy` (`did:...#<id>`), as sent, whatever the client that added
  it.

### HTTP client addresses

The requests sent to a destination users chose (a host named in a DID
document, an OAuth `client_id`, a handle, …) get `_OTHER` as `server.address`,
and no `server.port`, on `http.client.request.duration`, which would otherwise
get a series for each host anyone makes the service call. Their HTTP client
span keeps their host. `@atproto-labs/fetch-node` reports these requests: its
SSRF-protected fetches do, and so do the undici dispatchers that compose its
`untrustedDestinationInterceptor`.

### XRPC server metrics

The XRPC server instrumentation (one of the instrumentations `setup()` always
registers) records how long the requests `@atproto/xrpc-server` handles take to
start their response, and how they fail. How a service answers a request (e.g.
by calling other services) is left to traces, and to the service's own
instrumentations. `xrpcMetrics: false` drops these metrics.

```ts
await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  // Optional: drop the XRPC server metrics
  xrpcMetrics: false,
}))
```

| Metric                         | Type          | Attributes                                              |
| ------------------------------ | ------------- | ------------------------------------------------------- |
| `xrpc.server.time_to_headers`  | histogram (s) | `xrpc.input`, `xrpc.output`, `error.type`, `xrpc.phase` |
| `xrpc.server.response.aborted` | counter       | `xrpc.output`, `xrpc.abort.phase`, `xrpc.abort.by`      |

- `time_to_headers` runs from the start of the request to its response
  headers, or to its closing when it had none (e.g. the client gave up first).
  A response that waits on a slow upstream service until that service times
  out is counted with the time it took to fail: with a 30s upstream timeout,
  those land in the `+Inf` bucket.
- `error.type` is the status of the requests answered with an error (4xx and
  5xx), and `xrpc.phase` the step that failed: `routing` (the catchall
  rejected the NSID or the HTTP method), `params`, `auth`, `input`,
  `rate_limit`, `handler`, or `response` (a method's output failed
  validation). Failures that clients cause (4xx) can be told from server
  errors (5xx) by `error.type`.
- `xrpc.input` (`none`, `buffered`, `stream`) and `xrpc.output` (`empty`,
  `buffered`, `stream`, `redirect`, `error`) describe how the request and the
  response bodies of the methods are handled. The catchall's requests have
  neither.
- `xrpc.abort.phase` (`before_headers`, `during_body`) and `xrpc.abort.by`
  (`client`, `server`) describe a response closed before being fully sent. It
  is the server's when the server destroyed it with an error (e.g. the stream
  its body was piped from, such as an upstream response, failed) before the
  client left.
- Each `xrpc.server.*` metric is limited to 1000 attribute sets per process.

#### Supported versions

- `@atproto/xrpc-server`, from the version that publishes its diagnostics
  channels (`XRPC_REQUEST_CHANNEL`, `XRPC_STEP_CHANNELS`). Requests served by
  earlier versions get no XRPC server metrics, step spans or XRPC attributes.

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
XRPC attribute keys (e.g. `ATTR_XRPC_METHOD`, `ATTR_XRPC_PROXY`,
`ATTR_XRPC_PHASE`), the bsync
stash attribute keys (`ATTR_BSYNC_NAMESPACE`,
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
