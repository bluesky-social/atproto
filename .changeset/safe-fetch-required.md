---
'@atproto-labs/did-resolver': minor
'@atproto-labs/handle-resolver': minor
'@atproto-labs/identity-resolver': minor
'@atproto/lex-resolver': minor
'@atproto/lex-server': minor
'@atproto/lex-space': minor
'@atproto/oauth-client': minor
'@atproto/oauth-resolver': minor
---

**Breaking:** outside of browsers and React Native apps, `safeFetch` is required for requests to hosts chosen by users, and its absence throws: by `@atproto-labs/did-resolver` (`did:web`), `@atproto-labs/handle-resolver` (well-known resolution), `@atproto-labs/identity-resolver` (`createIdentityResolver()`), `@atproto/oauth-resolver`, `@atproto/oauth-client`, `@atproto/lex-resolver` (`LexResolver`), `@atproto/lex-server` (`serviceAuth()`, unless given a `didResolver`) and `@atproto/lex-space` (`SpaceReader`, `SpaceClient`, `buildSpaceCredentialProvider()`).

`safeFetch` is used for the hosts named by DID documents, handles and OAuth metadata (including the PDS that `LexResolver` fetches a lexicon from, and the PDSes a `SpaceReader` reads from), and `fetch` for the trusted ones (e.g. the PLC directory). `@atproto/lex-space` takes both options. The metadata resolvers of `@atproto/oauth-resolver` and `OAuthSession` take their fetch functions in an options object. `DidWebMethod` and `WellKnownHandleResolver` keep theirs as `safeFetch` instead of `fetch`.
