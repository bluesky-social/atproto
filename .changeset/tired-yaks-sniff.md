---
"@atproto/lex-schema": patch
"@atproto/lex-server": patch
"@atproto/xrpc-server": patch
---

Add `InferParsedMethodInput`, `InferParsedMethodInputBody`, `InferParsedMethodOutput`, `InferParsedMethodOutputBody`, `InferPayloadInput`, `InferPayloadOutput`, `InferPayloadBodyInput` and `InferPayloadBodyOutput`. The unqualified `InferMethod*` and `InferPayload*` types describe a payload before parsing (fields with Lexicon defaults are optional); the `Parsed`/`Output` variants describe it after parsing (defaults applied). Procedure handlers now receive the parsed input type. Code that constructs a handler `input` itself must now include fields that have Lexicon defaults.
