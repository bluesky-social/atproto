# @atproto/oauth-resolver

## 0.1.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** outside of browsers and React Native apps, `safeFetch` is required for requests to hosts chosen by users, and its absence throws: by `@atproto-labs/did-resolver` (`did:web`), `@atproto-labs/handle-resolver` (well-known resolution), `@atproto-labs/identity-resolver` (`createIdentityResolver()`), `@atproto/oauth-resolver`, `@atproto/oauth-client`, `@atproto/lex-resolver` (`LexResolver`), `@atproto/lex-server` (`serviceAuth()`, unless given a `didResolver`) and `@atproto/lex-space` (`SpaceReader`, `SpaceClient`, `buildSpaceCredentialProvider()`).
  
  `safeFetch` is used for the hosts named by DID documents, handles and OAuth metadata (including the PDS that `LexResolver` fetches a lexicon from, and the PDSes a `SpaceReader` reads from), and `fetch` for the trusted ones (e.g. the PLC directory). `@atproto/lex-space` takes both options. The metadata resolvers of `@atproto/oauth-resolver` and `OAuthSession` take their fetch functions in an options object. `DidWebMethod` and `WellKnownHandleResolver` keep theirs as `safeFetch` instead of `fetch`.

### Patch Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - The metadata resolvers request their metadata with `redirect: 'error'`, so that a redirect makes the request fail, rather than answer with an unexpected status.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - The metadata resolvers bound the metadata they fetch, whatever the `safeFetch` they are given: to 10 seconds and 256 KiB by default, which their `timeout` and `maxSize` options change.
- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12)]:
  - @atproto-labs/fetch@0.6.0
  - @atproto-labs/identity-resolver@0.6.0

## 0.0.8

### Patch Changes

- Updated dependencies [[`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto-labs/fetch@0.5.1
  - @atproto/oauth-types@0.9.1
  - @atproto-labs/identity-resolver@0.5.1

## 0.0.7

### Patch Changes

- Updated dependencies [[`aff3451`](https://github.com/bluesky-social/atproto/commit/aff3451f3199cf985ede07c56159dd8c0d9dc65d)]:
  - @atproto/oauth-types@0.9.0

## 0.0.6

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/did@0.5.7
  - @atproto-labs/identity-resolver@0.5.0
  - @atproto/oauth-types@0.8.1

## 0.0.5

### Patch Changes

- Updated dependencies [[`c9d2ad9`](https://github.com/bluesky-social/atproto/commit/c9d2ad93cf0f3527622a72842d867c4cf70dc993), [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41), [`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff), [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41)]:
  - @atproto-labs/fetch@0.5.0
  - @atproto-labs/identity-resolver@0.4.15

## 0.0.4

### Patch Changes

- [#5950](https://github.com/bluesky-social/atproto/pull/5950) [`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update `vitest` to v5, `vite` to v8.3.8 and `rolldown` to v1.3.3 (dev dependencies)
- Updated dependencies [[`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4)]:
  - @atproto-labs/fetch@0.4.3
  - @atproto-labs/simple-store@0.5.2
  - @atproto/oauth-types@0.8.0
  - @atproto-labs/identity-resolver@0.4.14
  - @atproto-labs/simple-store-memory@0.2.7

## 0.0.3

### Patch Changes

- Updated dependencies [[`a93db66`](https://github.com/bluesky-social/atproto/commit/a93db663f51405031b9fc12b6f57968a435fddec)]:
  - @atproto-labs/fetch@0.4.2
  - @atproto-labs/identity-resolver@0.4.13

## 0.0.2

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/fetch@0.4.1
  - @atproto-labs/identity-resolver@0.4.12

## 0.0.1

### Patch Changes

- [#5687](https://github.com/bluesky-social/atproto/pull/5687) [`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Factorize `OAuthResolver` logic in separate `@atproto/oauth-resolver` package (out of `@atproto/oauth-client`)
