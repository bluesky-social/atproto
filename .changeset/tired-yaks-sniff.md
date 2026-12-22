---
"@atproto/lex-schema": patch
"@atproto/lex-server": patch
"@atproto/xrpc-server": patch
---

Add `InferParsedMethodInput` so procedure handlers see fields with Lexicon defaults as required after parsing. Callers can still omit those fields.
