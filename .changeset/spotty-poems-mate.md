---
'@atproto/lex-json': patch
---

Make `lexParseJsonBytes` reject malformed UTF-8 and a leading byte order mark in strict mode. In non-strict mode, it now ignores a leading byte order mark (like `Body#json()`) instead of rejecting it.
