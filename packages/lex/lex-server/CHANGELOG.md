# @atproto/lex-server

## 0.4.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** outside of browsers and React Native apps, `safeFetch` is required for requests to hosts chosen by users, and its absence throws: by `@atproto-labs/did-resolver` (`did:web`), `@atproto-labs/handle-resolver` (well-known resolution), `@atproto-labs/identity-resolver` (`createIdentityResolver()`), `@atproto/oauth-resolver`, `@atproto/oauth-client`, `@atproto/lex-resolver` (`LexResolver`), `@atproto/lex-server` (`serviceAuth()`, unless given a `didResolver`) and `@atproto/lex-space` (`SpaceReader`, `SpaceClient`, `buildSpaceCredentialProvider()`).
  
  `safeFetch` is used for the hosts named by DID documents, handles and OAuth metadata (including the PDS that `LexResolver` fetches a lexicon from, and the PDSes a `SpaceReader` reads from), and `fetch` for the trusted ones (e.g. the PLC directory). `@atproto/lex-space` takes both options. The metadata resolvers of `@atproto/oauth-resolver` and `OAuthSession` take their fetch functions in an options object. `DidWebMethod` and `WellKnownHandleResolver` keep theirs as `safeFetch` instead of `fetch`.

### Patch Changes

- [#6216](https://github.com/bluesky-social/atproto/pull/6216) [`994e3a2`](https://github.com/bluesky-social/atproto/commit/994e3a26e833b577a173b72ab6a3ddac0c9a7ba0) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `InferParsedMethodInput`, `InferParsedMethodInputBody`, `InferParsedMethodOutput`, `InferParsedMethodOutputBody`, `InferPayloadInput`, `InferPayloadOutput`, `InferPayloadBodyInput` and `InferPayloadBodyOutput`. The unqualified `InferMethod*` and `InferPayload*` types describe a payload before parsing (fields with Lexicon defaults are optional); the `Parsed`/`Output` variants describe it after parsing (defaults applied). Procedure handlers now receive the parsed input type. Code that constructs a handler `input` itself must now include fields that have Lexicon defaults.
- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`994e3a2`](https://github.com/bluesky-social/atproto/commit/994e3a26e833b577a173b72ab6a3ddac0c9a7ba0)]:
  - @atproto-labs/did-resolver@0.5.0
  - @atproto/lex-schema@0.4.3
  - @atproto/lex-rpc@0.3.6

## 0.3.6

### Patch Changes

- Updated dependencies [[`ed37ea1`](https://github.com/bluesky-social/atproto/commit/ed37ea1e060b93e110276ddb9673daca85c0c5f1)]:
  - @atproto/lex-data@0.1.13
  - @atproto/lex-cbor@0.1.13
  - @atproto/lex-json@0.2.1
  - @atproto/lex-rpc@0.3.5
  - @atproto/lex-schema@0.4.2

## 0.3.5

### Patch Changes

- Updated dependencies [[`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto/lex-rpc@0.3.4
  - @atproto-labs/did-resolver@0.4.1

## 0.3.4

### Patch Changes

- [#4856](https://github.com/bluesky-social/atproto/pull/4856) [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Parse JSON payloads stored or received as bytes with `lexParseJsonBytes`.

- [#6132](https://github.com/bluesky-social/atproto/pull/6132) [`971738c`](https://github.com/bluesky-social/atproto/commit/971738cff1d2d1a18292e24cb173c2918d65b859) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Respond with 400 `InvalidRequest` instead of 500 to JSON request bodies that cannot be parsed.
- Updated dependencies [[`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb)]:
  - @atproto/lex-data@0.1.12
  - @atproto/lex-json@0.2.0
  - @atproto/lex-rpc@0.3.3
  - @atproto/lex-cbor@0.1.12
  - @atproto/lex-schema@0.4.1

## 0.3.3

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/crypto@0.5.9
  - @atproto/did@0.5.7
  - @atproto-labs/did-resolver@0.4.0
  - @atproto/lex-schema@0.4.0
  - @atproto/lex-rpc@0.3.2

## 0.3.2

### Patch Changes

- [#6055](https://github.com/bluesky-social/atproto/pull/6055) [`3d7a1a6`](https://github.com/bluesky-social/atproto/commit/3d7a1a6eed43878e0ad52015a22706733eda5678) Thanks [@matthieusieben](https://github.com/matthieusieben)! - On Node.js, a request upgraded to a WebSocket now has a 101 `statusCode` on its `ServerResponse` once the handshake completes. HTTP server metrics, which read it when the response closes, no longer report subscriptions as 200 responses lasting the whole connection.

## 0.3.1

### Patch Changes

- [#6035](https://github.com/bluesky-social/atproto/pull/6035) [`813ad0c`](https://github.com/bluesky-social/atproto/commit/813ad0c29a0423aaeb6e9fcc7271019d3f942c53) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `onHealthCheckError` option, called with a `LexServerError` when the `healthCheck` handler throws a server error (5xx)

- [#6035](https://github.com/bluesky-social/atproto/pull/6035) [`813ad0c`](https://github.com/bluesky-social/atproto/commit/813ad0c29a0423aaeb6e9fcc7271019d3f942c53) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Accept `HEAD` requests on `/xrpc/_health`, pass the `ConnectionInfo` to the `healthCheck` handler, and set `cache-control: max-age=5` on its response

- [#6040](https://github.com/bluesky-social/atproto/pull/6040) [`2fdc0de`](https://github.com/bluesky-social/atproto/commit/2fdc0ded580ff56b7c1c24926234ef98ce7da3d7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Detect request aborts with `isCausedBySignal` from `@atproto/lex-rpc`: an error that is a non-`Error` abort reason, or that has the abort reason deeper in its cause chain, now produces a 499 and is not reported to `onHandlerError` or `onSocketError`

- [#6035](https://github.com/bluesky-social/atproto/pull/6035) [`813ad0c`](https://github.com/bluesky-social/atproto/commit/813ad0c29a0423aaeb6e9fcc7271019d3f942c53) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Export `invalidRequestResponse(message, status = 400, headers?)` helper, which builds an XRPC `InvalidRequest` JSON error `Response`

- [#6035](https://github.com/bluesky-social/atproto/pull/6035) [`813ad0c`](https://github.com/bluesky-social/atproto/commit/813ad0c29a0423aaeb6e9fcc7271019d3f942c53) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Properly handle error thrown from the healthCheck function
- Updated dependencies [[`2fdc0de`](https://github.com/bluesky-social/atproto/commit/2fdc0ded580ff56b7c1c24926234ef98ce7da3d7), [`6a61eaf`](https://github.com/bluesky-social/atproto/commit/6a61eafd85b32fcefa37f327b2a51b7f923692ac)]:
  - @atproto/lex-rpc@0.3.1

## 0.3.0

### Minor Changes

- [#6024](https://github.com/bluesky-social/atproto/pull/6024) [`59662dd`](https://github.com/bluesky-social/atproto/commit/59662dddf943cb616bc460c40bab859559e06f06) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** WebSocket compression (permessage-deflate) is now disabled by default on Node.js, as in `ws`. It costs a zlib stream per connection and compresses every message, which limits how many subscribers a process can serve. Enable it with the new `perMessageDeflate` option of `serve()`, `createServer()`, `toRequestListener()` and `sendResponse()`, which accepts `ws`'s options, e.g. `{ serverNoContextTakeover: true, threshold: 1024 }`.

### Patch Changes

- [#6024](https://github.com/bluesky-social/atproto/pull/6024) [`59662dd`](https://github.com/bluesky-social/atproto/commit/59662dddf943cb616bc460c40bab859559e06f06) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Subscriptions yield to the event loop at least every 10ms. A handler that yields messages without awaiting, such as one replaying a backlog, no longer blocks I/O and timers, including the server's own termination, for as long as the socket accepts writes.

- [#6024](https://github.com/bluesky-social/atproto/pull/6024) [`59662dd`](https://github.com/bluesky-social/atproto/commit/59662dddf943cb616bc460c40bab859559e06f06) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `terminate()` now closes WebSocket connections with a 1001 (Going Away) status code, which aborts their subscription handlers, instead of leaving them open until `gracefulTerminationTimeout` expires. When `gracefulTerminationTimeout` is not set, `terminate()` now waits up to 1 second for in-flight requests to complete, instead of closing every connection immediately.

## 0.2.9

### Patch Changes

- [#6021](https://github.com/bluesky-social/atproto/pull/6021) [`fbe2ebb`](https://github.com/bluesky-social/atproto/commit/fbe2ebbf244d139f3c949b145ff2b461b425a5b1) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `onHandlerError` is now only called for server errors (5xx), as documented. Client errors (4xx), such as invalid params or input, authentication failures, or a `LexServerError` with a 4xx status thrown by a handler, are no longer reported.
- Updated dependencies [[`315aba7`](https://github.com/bluesky-social/atproto/commit/315aba7d157f2e7376b56e927e9bc088a3a622c1), [`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff), [`315aba7`](https://github.com/bluesky-social/atproto/commit/315aba7d157f2e7376b56e927e9bc088a3a622c1), [`2ed73cc`](https://github.com/bluesky-social/atproto/commit/2ed73cc657769447d2617f1c3642b06f69b69dc5), [`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff)]:
  - @atproto/lex-rpc@0.3.0
  - @atproto/lex-schema@0.3.2
  - @atproto-labs/did-resolver@0.3.15

## 0.2.8

### Patch Changes

- Updated dependencies [[`9901412`](https://github.com/bluesky-social/atproto/commit/9901412468741c11399c130a39aa44bc7dd06cb8)]:
  - @atproto/lex-json@0.1.11
  - @atproto/lex-rpc@0.2.2

## 0.2.7

### Patch Changes

- [#5789](https://github.com/bluesky-social/atproto/pull/5789) [`57c2b30`](https://github.com/bluesky-social/atproto/commit/57c2b3086b17bccd13b48ab7555292ef4ecf29c2) Thanks [@kuldeepsinh19](https://github.com/kuldeepsinh19)! - Fix `request.signal` being aborted by `@atproto/lex-server/nodejs` as soon as the request body was read. The signal is now aborted when the response closes before completing (e.g. the client disconnected).
- Updated dependencies [[`ee63e5e`](https://github.com/bluesky-social/atproto/commit/ee63e5ede255e40251a9e761befec9d623dfb1ec)]:
  - @atproto/lex-schema@0.3.1
  - @atproto/lex-rpc@0.2.1

## 0.2.6

### Patch Changes

- [#5950](https://github.com/bluesky-social/atproto/pull/5950) [`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update `vitest` to v5, `vite` to v8.3.8 and `rolldown` to v1.3.3 (dev dependencies)

- [#5948](https://github.com/bluesky-social/atproto/pull/5948) [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use `formatDidVerificationMethod()` from `@atproto/crypto` to derive the atproto signing key.
- Updated dependencies [[`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7), [`118a827`](https://github.com/bluesky-social/atproto/commit/118a82770430c01ed47ded26569fffcbd68afcf4), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`6ee0f4d`](https://github.com/bluesky-social/atproto/commit/6ee0f4d7971dcc71efaab785aff4d4ef341a1c32), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`6ee0f4d`](https://github.com/bluesky-social/atproto/commit/6ee0f4d7971dcc71efaab785aff4d4ef341a1c32), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd)]:
  - @atproto/lex-rpc@0.2.0
  - @atproto/lex-cbor@0.1.11
  - @atproto/lex-data@0.1.11
  - @atproto/lex-json@0.1.10
  - @atproto/lex-schema@0.3.0
  - @atproto/crypto@0.5.8
  - @atproto-labs/did-resolver@0.3.14

## 0.2.5

### Patch Changes

- Updated dependencies [[`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b), [`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b), [`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b)]:
  - @atproto/lex-rpc@0.1.0

## 0.2.4

### Patch Changes

- Updated dependencies [[`ac78dcf`](https://github.com/bluesky-social/atproto/commit/ac78dcf2cba6505f822b6db093a14d489eee1c49)]:
  - @atproto/lex-cbor@0.1.10

## 0.2.3

### Patch Changes

- Updated dependencies [[`8c841f6`](https://github.com/bluesky-social/atproto/commit/8c841f6e73c8365c2dfe816c0613aa9c50490361), [`8c841f6`](https://github.com/bluesky-social/atproto/commit/8c841f6e73c8365c2dfe816c0613aa9c50490361), [`8c841f6`](https://github.com/bluesky-social/atproto/commit/8c841f6e73c8365c2dfe816c0613aa9c50490361), [`8c841f6`](https://github.com/bluesky-social/atproto/commit/8c841f6e73c8365c2dfe816c0613aa9c50490361)]:
  - @atproto/lex-data@0.1.10
  - @atproto/lex-cbor@0.1.9
  - @atproto/lex-schema@0.2.11
  - @atproto/lex-json@0.1.9
  - @atproto/lex-rpc@0.0.3

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/did-resolver@0.3.13

## 0.2.1

### Patch Changes

- Updated dependencies [[`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545), [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545), [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545)]:
  - @atproto/lex-cbor@0.1.8
  - @atproto/lex-data@0.1.9
  - @atproto/lex-json@0.1.8
  - @atproto/lex-schema@0.2.10
  - @atproto-labs/did-resolver@0.3.12
  - @atproto/lex-rpc@0.0.2

## 0.2.0

### Minor Changes

- [#5591](https://github.com/bluesky-social/atproto/pull/5591) [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Refactor around a new, lower-level, `@atproto/lex-rpc` package for making XRPC requests. `@atproto/lex-client` re-exports everything from `@atproto/lex-rpc`, allowing it to stay backwards compatible, and contains logic related to making XRPC requests in the context of manipulating an AT Protocol repository with an authenticated session. This refactor also allows `@atproto/lex-client` to depend on `@atproto/lex-installer`, while also allowing `@atproto/lex-installer` to make XRPC requests (using the lower level `@atproto/lex-rpc`).

### Patch Changes

- Updated dependencies [[`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2)]:
  - @atproto/lex-schema@0.2.9
  - @atproto/lex-rpc@0.0.1
  - @atproto-labs/did-resolver@0.3.11

## 0.1.21

### Patch Changes

- Updated dependencies [[`f8ed258`](https://github.com/bluesky-social/atproto/commit/f8ed25853dc91a16639decfaee2e0dcbb60808cd), [`e8b89ff`](https://github.com/bluesky-social/atproto/commit/e8b89ff4c211a10519b54bd83eb64950035942c3)]:
  - @atproto/crypto@0.5.7
  - @atproto/lex-data@0.1.8
  - @atproto/lex-cbor@0.1.7
  - @atproto/lex-client@0.3.7
  - @atproto/lex-json@0.1.7
  - @atproto/lex-schema@0.2.8

## 0.1.20

### Patch Changes

- Updated dependencies [[`5019f55`](https://github.com/bluesky-social/atproto/commit/5019f5537317ee75ad4527db212bc27c3085fe67)]:
  - @atproto/crypto@0.5.6
  - @atproto/did@0.5.6
  - @atproto-labs/did-resolver@0.3.10

## 0.1.19

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/did-resolver@0.3.9

## 0.1.18

### Patch Changes

- Updated dependencies [[`fe4087e`](https://github.com/bluesky-social/atproto/commit/fe4087ecb7a7cc53c7081c9f97d49121e5251c36)]:
  - @atproto/crypto@0.5.5
  - @atproto/did@0.5.5
  - @atproto-labs/did-resolver@0.3.8

## 0.1.17

### Patch Changes

- Updated dependencies [[`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222), [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222)]:
  - @atproto/lex-schema@0.2.7
  - @atproto/lex-client@0.3.6

## 0.1.16

### Patch Changes

- Updated dependencies [[`ec29fcd`](https://github.com/bluesky-social/atproto/commit/ec29fcdb4e0ce098fb1473feebe876a94b1c8e33)]:
  - @atproto/lex-client@0.3.5

## 0.1.15

### Patch Changes

- Updated dependencies []:
  - @atproto/lex-client@0.3.4
  - @atproto/lex-schema@0.2.6

## 0.1.14

### Patch Changes

- [#5359](https://github.com/bluesky-social/atproto/pull/5359) [`aadb103`](https://github.com/bluesky-social/atproto/commit/aadb10349497d7c6b6ce5641dbbb1fd940dd5b12) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Remove timing races from WebSocket, background indexing, firehose, and Ozone materialized-view tests.

## 0.1.13

### Patch Changes

- Updated dependencies [[`8b55a4a`](https://github.com/bluesky-social/atproto/commit/8b55a4ab69c24e5038f67c479b3b9953666ea0c2)]:
  - @atproto/lex-schema@0.2.5
  - @atproto/lex-client@0.3.3

## 0.1.12

### Patch Changes

- [#5295](https://github.com/bluesky-social/atproto/pull/5295) [`6a3d607`](https://github.com/bluesky-social/atproto/commit/6a3d6073cb66c527b5b109242049c85c36b9658c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update vitest dependencies

- [#5301](https://github.com/bluesky-social/atproto/pull/5301) [`8c07338`](https://github.com/bluesky-social/atproto/commit/8c07338232aa69427aa65322a555f70e0211d6d7) Thanks [@43081j](https://github.com/43081j)! - Switch from destructured default imports to named imports of CommonJS dependencies.

- Updated dependencies [[`6a3d607`](https://github.com/bluesky-social/atproto/commit/6a3d6073cb66c527b5b109242049c85c36b9658c)]:
  - @atproto/lex-client@0.3.2
  - @atproto/lex-schema@0.2.4
  - @atproto/lex-cbor@0.1.6
  - @atproto/lex-data@0.1.7
  - @atproto/lex-json@0.1.6
  - @atproto-labs/did-resolver@0.3.7

## 0.1.11

### Patch Changes

- Updated dependencies [[`95aa1d6`](https://github.com/bluesky-social/atproto/commit/95aa1d6dfea71316d5f30dd8bd4ed48afac31c81)]:
  - @atproto/lex-client@0.3.1
  - @atproto/lex-schema@0.2.3
  - @atproto/lex-cbor@0.1.5
  - @atproto/lex-data@0.1.6
  - @atproto/lex-json@0.1.5

## 0.1.10

### Patch Changes

- Updated dependencies [[`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a)]:
  - @atproto-labs/did-resolver@0.3.6

## 0.1.9

### Patch Changes

- Updated dependencies [[`f8267c3`](https://github.com/bluesky-social/atproto/commit/f8267c3ada1645a2472c81c1ba95157466108b6e)]:
  - @atproto/lex-client@0.3.0

## 0.1.8

### Patch Changes

- Updated dependencies [[`1570e44`](https://github.com/bluesky-social/atproto/commit/1570e4471bffb1f3e5e6907f031d025db9ef3198)]:
  - @atproto/lex-schema@0.2.2
  - @atproto/lex-client@0.2.4

## 0.1.7

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f), [`cc6b901`](https://github.com/bluesky-social/atproto/commit/cc6b901496f607c0b477e48a23c94e6f727396c9), [`cc6b901`](https://github.com/bluesky-social/atproto/commit/cc6b901496f607c0b477e48a23c94e6f727396c9), [`cc6b901`](https://github.com/bluesky-social/atproto/commit/cc6b901496f607c0b477e48a23c94e6f727396c9), [`cc6b901`](https://github.com/bluesky-social/atproto/commit/cc6b901496f607c0b477e48a23c94e6f727396c9)]:
  - @atproto-labs/did-resolver@0.3.5
  - @atproto/lex-client@0.2.3
  - @atproto/lex-schema@0.2.1
  - @atproto/lex-cbor@0.1.4
  - @atproto/lex-data@0.1.5
  - @atproto/lex-json@0.1.4
  - @atproto/crypto@0.5.4
  - @atproto/did@0.5.4

## 0.1.6

### Patch Changes

- Updated dependencies [[`963b944`](https://github.com/bluesky-social/atproto/commit/963b9440190c7e59abc0c05de70ecea9cab6fe37), [`d1be0ce`](https://github.com/bluesky-social/atproto/commit/d1be0cead444ef95e64cac5ea5318edbec9d8112), [`963b944`](https://github.com/bluesky-social/atproto/commit/963b9440190c7e59abc0c05de70ecea9cab6fe37)]:
  - @atproto/lex-client@0.2.2
  - @atproto/lex-schema@0.2.0

## 0.1.5

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove invalid `require` export from package.json

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Build using `verbatimModuleSyntax`, reducing runtime import graph

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- Updated dependencies [[`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto-labs/did-resolver@0.3.4
  - @atproto/lex-client@0.2.1
  - @atproto/lex-schema@0.1.6
  - @atproto/lex-cbor@0.1.3
  - @atproto/lex-data@0.1.4
  - @atproto/lex-json@0.1.3
  - @atproto/crypto@0.5.3
  - @atproto/did@0.5.3

## 0.1.4

### Patch Changes

- Updated dependencies [[`8bcba69`](https://github.com/bluesky-social/atproto/commit/8bcba69cf1f02d09e07b51ce091918312029df63), [`8bcba69`](https://github.com/bluesky-social/atproto/commit/8bcba69cf1f02d09e07b51ce091918312029df63)]:
  - @atproto/lex-client@0.2.0

## 0.1.3

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7)]:
  - @atproto/crypto@0.5.2
  - @atproto/did@0.5.2
  - @atproto-labs/did-resolver@0.3.3
  - @atproto/lex-cbor@0.1.2
  - @atproto/lex-client@0.1.5
  - @atproto/lex-data@0.1.3
  - @atproto/lex-json@0.1.2
  - @atproto/lex-schema@0.1.5

## 0.1.2

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto-labs/did-resolver@0.3.2
  - @atproto/lex-client@0.1.4
  - @atproto/lex-schema@0.1.4
  - @atproto/lex-cbor@0.1.1
  - @atproto/lex-data@0.1.2
  - @atproto/lex-json@0.1.1
  - @atproto/crypto@0.5.1
  - @atproto/did@0.5.1

## 0.1.1

### Patch Changes

- Updated dependencies [[`60721e6`](https://github.com/bluesky-social/atproto/commit/60721e69c8db193eb817c4238ac447505ac855bc), [`60721e6`](https://github.com/bluesky-social/atproto/commit/60721e69c8db193eb817c4238ac447505ac855bc), [`622d365`](https://github.com/bluesky-social/atproto/commit/622d365aeb240133f40763a3b1c43981112837fc)]:
  - @atproto/lex-schema@0.1.2
  - @atproto/lex-client@0.1.3
  - @atproto/did@0.5.0
  - @atproto-labs/did-resolver@0.3.1

## 0.1.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`affb50c`](https://github.com/bluesky-social/atproto/commit/affb50c040b497a12631df99a6310f8e78cab557), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto/crypto@0.5.0
  - @atproto/did@0.4.0
  - @atproto/lex-cbor@0.1.0
  - @atproto/lex-client@0.1.0
  - @atproto/lex-data@0.1.0
  - @atproto/lex-json@0.1.0
  - @atproto/lex-schema@0.1.0
  - @atproto-labs/did-resolver@0.3.0

## 0.0.19

### Patch Changes

- Updated dependencies [[`d8b2374`](https://github.com/bluesky-social/atproto/commit/d8b2374e1592d1dec65a33439791bc141f02397a)]:
  - @atproto/lex-client@0.0.22

## 0.0.18

### Patch Changes

- [#4892](https://github.com/bluesky-social/atproto/pull/4892) [`6ccfa49`](https://github.com/bluesky-social/atproto/commit/6ccfa49cdf3f995dd6f30f594d284aa0fe395e61) Thanks [@essential-randomness](https://github.com/essential-randomness)! - Fix `lxm` service token validation

- Updated dependencies [[`2fd8d62`](https://github.com/bluesky-social/atproto/commit/2fd8d62708dc23de6ed21cbcccfebab68b19f588), [`907edfa`](https://github.com/bluesky-social/atproto/commit/907edfa1d16b1074bab4dc617d0bd1a810f3da02)]:
  - @atproto/lex-schema@0.0.20
  - @atproto/lex-client@0.0.21

## 0.0.17

### Patch Changes

- Updated dependencies [[`61e75af`](https://github.com/bluesky-social/atproto/commit/61e75af39e63217d915850b2f8ac8db5f92eed0b), [`26d793a`](https://github.com/bluesky-social/atproto/commit/26d793af95a6fb3a50f9b2a97187d8ac4fecf676), [`952354c`](https://github.com/bluesky-social/atproto/commit/952354c1dd458251f8b643d02f4b227d40c5df17)]:
  - @atproto/lex-client@0.0.20
  - @atproto/lex-schema@0.0.19
  - @atproto/lex-json@0.0.16
  - @atproto/lex-cbor@0.0.16

## 0.0.16

### Patch Changes

- Updated dependencies [[`c62651d`](https://github.com/bluesky-social/atproto/commit/c62651dd69f1e18bd854b66e499b91fee9eaa856), [`f6f100c`](https://github.com/bluesky-social/atproto/commit/f6f100c33700a7ff58a1458109cc7420131feed0), [`b6b231f`](https://github.com/bluesky-social/atproto/commit/b6b231f9c05cf90239d4a29aa0ae2592ea5ce928), [`c62651d`](https://github.com/bluesky-social/atproto/commit/c62651dd69f1e18bd854b66e499b91fee9eaa856), [`c62651d`](https://github.com/bluesky-social/atproto/commit/c62651dd69f1e18bd854b66e499b91fee9eaa856), [`f6f100c`](https://github.com/bluesky-social/atproto/commit/f6f100c33700a7ff58a1458109cc7420131feed0), [`f6f100c`](https://github.com/bluesky-social/atproto/commit/f6f100c33700a7ff58a1458109cc7420131feed0)]:
  - @atproto/lex-data@0.0.15
  - @atproto/lex-client@0.0.19
  - @atproto/lex-schema@0.0.18
  - @atproto/lex-json@0.0.15
  - @atproto/lex-cbor@0.0.16

## 0.0.15

### Patch Changes

- Updated dependencies [[`527f5d4`](https://github.com/bluesky-social/atproto/commit/527f5d4c5d0c9264c2ff6f23ad06a41163fc6809), [`527f5d4`](https://github.com/bluesky-social/atproto/commit/527f5d4c5d0c9264c2ff6f23ad06a41163fc6809), [`c4df84c`](https://github.com/bluesky-social/atproto/commit/c4df84cd78df68ee8cb7289e7b61b3a032ad484e), [`527f5d4`](https://github.com/bluesky-social/atproto/commit/527f5d4c5d0c9264c2ff6f23ad06a41163fc6809), [`a99dd58`](https://github.com/bluesky-social/atproto/commit/a99dd58b5fe1995e571cf5e7b0105355583efa93), [`e5e5bcf`](https://github.com/bluesky-social/atproto/commit/e5e5bcf85fbc0d418f05724d684e7265be6a0be9), [`ac6bd18`](https://github.com/bluesky-social/atproto/commit/ac6bd18f1dc3397dd29008eff2a1e40702a4e138), [`c5c6c7d`](https://github.com/bluesky-social/atproto/commit/c5c6c7dac3b08e5f63cc918f57705573028ad797)]:
  - @atproto/lex-schema@0.0.17
  - @atproto/lex-client@0.0.18

## 0.0.14

### Patch Changes

- Updated dependencies [[`6a88461`](https://github.com/bluesky-social/atproto/commit/6a88461c5aa9486269f0769b7a3d52f384581786), [`6a88461`](https://github.com/bluesky-social/atproto/commit/6a88461c5aa9486269f0769b7a3d52f384581786), [`df8328c`](https://github.com/bluesky-social/atproto/commit/df8328c3c2f211fe16ccf58fa9f3968465cbf2b0), [`6a88461`](https://github.com/bluesky-social/atproto/commit/6a88461c5aa9486269f0769b7a3d52f384581786), [`6a88461`](https://github.com/bluesky-social/atproto/commit/6a88461c5aa9486269f0769b7a3d52f384581786), [`6a88461`](https://github.com/bluesky-social/atproto/commit/6a88461c5aa9486269f0769b7a3d52f384581786)]:
  - @atproto/lex-client@0.0.17
  - @atproto/lex-schema@0.0.16
  - @atproto/lex-data@0.0.14
  - @atproto/lex-cbor@0.0.15
  - @atproto/lex-json@0.0.14

## 0.0.13

### Patch Changes

- Updated dependencies [[`5a2f884`](https://github.com/bluesky-social/atproto/commit/5a2f8847efd91252971fa243d21bd52ada7aa8f4), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe), [`112b159`](https://github.com/bluesky-social/atproto/commit/112b159ec293a5c3fff41237474a3788fc47f9ca), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe), [`3dc3791`](https://github.com/bluesky-social/atproto/commit/3dc37915436dec7e18c7dc9dcf01b72cad53fdbe)]:
  - @atproto/lex-client@0.0.16
  - @atproto/lex-schema@0.0.15

## 0.0.12

### Patch Changes

- [#4688](https://github.com/bluesky-social/atproto/pull/4688) [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add support for `/xrpc/_health` requests

- [#4688](https://github.com/bluesky-social/atproto/pull/4688) [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update error management to be more aligned with the way errors work in `@atproto/xrpc` and `@atproto/xrpc-server`

- [#4688](https://github.com/bluesky-social/atproto/pull/4688) [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `LexServerError` error class to encode errors destined to be returned as XRPC responses by an XRPC server

- [#4688](https://github.com/bluesky-social/atproto/pull/4688) [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow defining a custom `fallback` handler for non XRPC HTTP calls

- Updated dependencies [[`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7)]:
  - @atproto/lex-schema@0.0.14
  - @atproto/lex-data@0.0.13
  - @atproto/lex-client@0.0.15
  - @atproto/lex-cbor@0.0.14
  - @atproto/lex-json@0.0.13

## 0.0.11

### Patch Changes

- Updated dependencies [[`66b7295`](https://github.com/bluesky-social/atproto/commit/66b72950e8bcb39cac3382116bd282b3bb692f16)]:
  - @atproto/lex-cbor@0.0.13

## 0.0.10

### Patch Changes

- [#4660](https://github.com/bluesky-social/atproto/pull/4660) [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `LexValue` schema validation

- [#4660](https://github.com/bluesky-social/atproto/pull/4660) [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Improve typing accuracy of `ReadableStream` values

- Updated dependencies [[`39dea03`](https://github.com/bluesky-social/atproto/commit/39dea03c417a1da069962560505427a7aa25ad7a), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`39dea03`](https://github.com/bluesky-social/atproto/commit/39dea03c417a1da069962560505427a7aa25ad7a), [`39dea03`](https://github.com/bluesky-social/atproto/commit/39dea03c417a1da069962560505427a7aa25ad7a), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`39dea03`](https://github.com/bluesky-social/atproto/commit/39dea03c417a1da069962560505427a7aa25ad7a), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df), [`ea5df64`](https://github.com/bluesky-social/atproto/commit/ea5df64db9e408d2b320f5f75eb2878aef6bc6df)]:
  - @atproto/lex-schema@0.0.13
  - @atproto/lex-data@0.0.12
  - @atproto/lex-cbor@0.0.12
  - @atproto/lex-json@0.0.12

## 0.0.9

### Patch Changes

- [#4603](https://github.com/bluesky-social/atproto/pull/4603) [`7b9a98a`](https://github.com/bluesky-social/atproto/commit/7b9a98a763636c5f66a06da11fe6013f29dd9157) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix flaky test

- [#4601](https://github.com/bluesky-social/atproto/pull/4601) [`ed61c62`](https://github.com/bluesky-social/atproto/commit/ed61c62f3161fcde85ee9a93f8ed339c7e06c015) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix `exports` field in package.json

- [#4601](https://github.com/bluesky-social/atproto/pull/4601) [`ed61c62`](https://github.com/bluesky-social/atproto/commit/ed61c62f3161fcde85ee9a93f8ed339c7e06c015) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add JSDoc

- Updated dependencies [[`7b9a98a`](https://github.com/bluesky-social/atproto/commit/7b9a98a763636c5f66a06da11fe6013f29dd9157), [`7b9a98a`](https://github.com/bluesky-social/atproto/commit/7b9a98a763636c5f66a06da11fe6013f29dd9157), [`ed61c62`](https://github.com/bluesky-social/atproto/commit/ed61c62f3161fcde85ee9a93f8ed339c7e06c015), [`ed61c62`](https://github.com/bluesky-social/atproto/commit/ed61c62f3161fcde85ee9a93f8ed339c7e06c015), [`7b9a98a`](https://github.com/bluesky-social/atproto/commit/7b9a98a763636c5f66a06da11fe6013f29dd9157), [`7b9a98a`](https://github.com/bluesky-social/atproto/commit/7b9a98a763636c5f66a06da11fe6013f29dd9157), [`ed61c62`](https://github.com/bluesky-social/atproto/commit/ed61c62f3161fcde85ee9a93f8ed339c7e06c015)]:
  - @atproto/lex-schema@0.0.12
  - @atproto/lex-json@0.0.11
  - @atproto/lex-cbor@0.0.11
  - @atproto/lex-data@0.0.11

## 0.0.8

### Patch Changes

- [#4589](https://github.com/bluesky-social/atproto/pull/4589) [`369bb02`](https://github.com/bluesky-social/atproto/commit/369bb02b9f80f0e15e5242e54f09bd4e01117f3a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make `LexRouter.handlers` property public

- [#4589](https://github.com/bluesky-social/atproto/pull/4589) [`369bb02`](https://github.com/bluesky-social/atproto/commit/369bb02b9f80f0e15e5242e54f09bd4e01117f3a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Expose `sendResponse` for writing a `Response` object to a NodeJS `ServerResponse`

- Updated dependencies [[`369bb02`](https://github.com/bluesky-social/atproto/commit/369bb02b9f80f0e15e5242e54f09bd4e01117f3a)]:
  - @atproto/lex-data@0.0.10
  - @atproto/lex-cbor@0.0.10
  - @atproto/lex-json@0.0.10
  - @atproto/lex-schema@0.0.11

## 0.0.7

### Patch Changes

- Updated dependencies [[`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e), [`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e)]:
  - @atproto/did@0.3.0
  - @atproto-labs/did-resolver@0.2.6

## 0.0.6

### Patch Changes

- [#4562](https://github.com/bluesky-social/atproto/pull/4562) [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rename `handle()` method to `fetch()`

- Updated dependencies [[`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`aaedafc`](https://github.com/bluesky-social/atproto/commit/aaedafc6baef106b85e0954d8474cec21c00c1c2), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`ecf5921`](https://github.com/bluesky-social/atproto/commit/ecf59214d59d9d2530c197c0679d26e76c6a60ef), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b)]:
  - @atproto/lex-schema@0.0.10
  - @atproto/lex-cbor@0.0.9
  - @atproto/lex-json@0.0.9
  - @atproto/lex-data@0.0.9

## 0.0.5

### Patch Changes

- Updated dependencies [[`dfd4bee`](https://github.com/bluesky-social/atproto/commit/dfd4bee4abbc1a3e53531bb499a6f3169c13ed9e), [`dfd4bee`](https://github.com/bluesky-social/atproto/commit/dfd4bee4abbc1a3e53531bb499a6f3169c13ed9e), [`dfd4bee`](https://github.com/bluesky-social/atproto/commit/dfd4bee4abbc1a3e53531bb499a6f3169c13ed9e), [`dfd4bee`](https://github.com/bluesky-social/atproto/commit/dfd4bee4abbc1a3e53531bb499a6f3169c13ed9e)]:
  - @atproto/lex-data@0.0.8
  - @atproto/lex-cbor@0.0.8
  - @atproto/lex-json@0.0.8
  - @atproto/lex-schema@0.0.9

## 0.0.4

### Patch Changes

- Updated dependencies [[`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe), [`d78484f`](https://github.com/bluesky-social/atproto/commit/d78484f94d8ba1352ec66030115000d515c9dafe)]:
  - @atproto/lex-data@0.0.7
  - @atproto/lex-schema@0.0.8
  - @atproto/lex-cbor@0.0.7
  - @atproto/lex-json@0.0.7

## 0.0.3

### Patch Changes

- [#4501](https://github.com/bluesky-social/atproto/pull/4501) [`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add service auth authentication method

- Updated dependencies [[`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98), [`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98), [`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98), [`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98), [`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98)]:
  - @atproto/lex-data@0.0.6
  - @atproto/did@0.2.4
  - @atproto/lex-schema@0.0.7
  - @atproto/lex-cbor@0.0.6
  - @atproto/lex-json@0.0.6
  - @atproto-labs/did-resolver@0.2.5

## 0.0.2

### Patch Changes

- [#4498](https://github.com/bluesky-social/atproto/pull/4498) [`e9f065f`](https://github.com/bluesky-social/atproto/commit/e9f065fce85cd7940617eb611050e6ef65c54c04) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add AbortSignal to context

## 0.0.1

### Patch Changes

- [#4443](https://github.com/bluesky-social/atproto/pull/4443) [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add new XRPC server library

- Updated dependencies [[`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c), [`9af7a2d`](https://github.com/bluesky-social/atproto/commit/9af7a2d12240e91248610ce4fe7d93387733c59c)]:
  - @atproto/lex-schema@0.0.6
  - @atproto/lex-data@0.0.5
  - @atproto/lex-cbor@0.0.5
  - @atproto/lex-json@0.0.5
