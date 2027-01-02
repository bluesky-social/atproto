---
'@atproto/lex-rpc': minor
'@atproto/bsky': patch
---

`XrpcResponseError.toDownstreamError()` returns only the `retry-after` and `atproto-*` headers of the upstream response, and no `headers` when there is none, rather than every header but the hop-by-hop ones. The other headers of an upstream response (`set-cookie`, CORS, `www-authenticate`, `content-type`…) must not be sent downstream as they are.

`app.bsky.feed.getFeed` passes on the `retry-after` and `atproto-*` headers of a feed generator's error.
