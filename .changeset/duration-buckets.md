---
"@atproto-labs/opentelemetry-node": minor
---

Record `http.server.request.duration` and `http.client.request.duration` with the bucket boundaries of `DURATION_BUCKETS` (`0.05`, `0.25`, `1`, `2.5`, `5`, `10` and `30` s, 8 buckets) rather than the 14 boundaries of the HTTP semantic conventions (15 buckets). Queries reading the buckets this removes (`le` of `0.005`, `0.01`, `0.025`, `0.075`, `0.1`, `0.5`, `0.75` and `7.5`) must use one of the remaining ones. `xrpc.server.time_to_headers` uses the same boundaries.
