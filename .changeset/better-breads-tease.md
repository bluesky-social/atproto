---
'@atproto/lex-data': patch
---

Decode UTF-8 with `TextDecoder` in `utf8FromBytes` in every environment, keeping a leading byte order mark in all of them (browsers used to skip it).
