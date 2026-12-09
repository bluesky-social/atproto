---
'@atproto/pds': patch
---

Record the XRPC server metrics of `@atproto-labs/opentelemetry-node` whenever OpenTelemetry is enabled: requests forwarded through `pipethrough()` are `forward`, background tasks don't count as upstream time, and the HTTP client metric only keeps the addresses of the configured services (plus `PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST`), with its buckets changed to 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10 and 30 seconds. `PDS_OTEL_XRPC_SERVICE_DIDS` adds service DIDs (e.g. a chat service's) to the configured ones.
