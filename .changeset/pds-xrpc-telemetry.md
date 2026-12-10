---
'@atproto/pds': patch
---

Report the services requests are proxied to on the XRPC server metrics of `@atproto-labs/opentelemetry-node`: the configured AppView (`#bsky_appview`), moderation and report services (`#atproto_labeler`), plus the `atproto-proxy` values in `PDS_OTEL_XRPC_KNOWN_PROXIES` (e.g. `did:web:api.bsky.chat#bsky_chat`). The HTTP client duration metric now only keeps the addresses of the configured services (plus `PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST`), with its buckets changed to 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10 and 30 seconds.
