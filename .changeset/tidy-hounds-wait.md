---
'@atproto/lex-rpc': patch
---

Bound the parsing of JSON responses to `MAX_PAYLOAD_NESTED_LEVELS` (5,000) levels of nesting when `strictResponseProcessing` is enabled (the default), and not to the stricter limits that apply to individual records, which responses can wrap. Responses are not limited when it is disabled.
