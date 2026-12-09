---
'@atproto/pds': patch
---

Record the XRPC server metrics of `@atproto-labs/opentelemetry-node` whenever OpenTelemetry is enabled: requests forwarded through `pipethrough()` are `forward`, background tasks don't count as upstream time, and the HTTP client metric only keeps the addresses of the configured services (plus `PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST`). `PDS_OTEL_XRPC_SERVICE_DIDS` adds service DIDs (e.g. a chat service's) to the configured ones.
