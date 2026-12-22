# @atproto/lex-space

## 0.2.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** outside of browsers and React Native apps, `safeFetch` is required for requests to hosts chosen by users, and its absence throws: by `@atproto-labs/did-resolver` (`did:web`), `@atproto-labs/handle-resolver` (well-known resolution), `@atproto-labs/identity-resolver` (`createIdentityResolver()`), `@atproto/oauth-resolver`, `@atproto/oauth-client`, `@atproto/lex-resolver` (`LexResolver`), `@atproto/lex-server` (`serviceAuth()`, unless given a `didResolver`) and `@atproto/lex-space` (`SpaceReader`, `SpaceClient`, `buildSpaceCredentialProvider()`).
  
  `safeFetch` is used for the hosts named by DID documents, handles and OAuth metadata (including the PDS that `LexResolver` fetches a lexicon from, and the PDSes a `SpaceReader` reads from), and `fetch` for the trusted ones (e.g. the PLC directory). `@atproto/lex-space` takes both options. The metadata resolvers of `@atproto/oauth-resolver` and `OAuthSession` take their fetch functions in an options object. `DidWebMethod` and `WellKnownHandleResolver` keep theirs as `safeFetch` instead of `fetch`.

### Patch Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `SpaceReader` and `SpaceClient` pass their DID resolver options (`didCache`, `onDidCacheError`, `plcDirectoryUrl`, …) on to the DID resolver they create, and to their default credential provider. `uri` is a getter.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `Spaces`, which opens and creates spaces (`openSpace()`, `createSpace()`, `openReader()`) with options set once, for an app or a service: `safeFetch`, `fetch`, DID resolution, and the client attestation and notification registration providers. The spaces it opens share one DID resolver.
- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`994e3a2`](https://github.com/bluesky-social/atproto/commit/994e3a26e833b577a173b72ab6a3ddac0c9a7ba0)]:
  - @atproto-labs/did-resolver@0.5.0
  - @atproto-labs/fetch@0.6.0
  - @atproto/lex-schema@0.4.3
  - @atproto/lex-client@0.7.6
  - @atproto/space@0.1.3

## 0.1.3

### Patch Changes

- Updated dependencies [[`ed37ea1`](https://github.com/bluesky-social/atproto/commit/ed37ea1e060b93e110276ddb9673daca85c0c5f1)]:
  - @atproto/lex-data@0.1.13
  - @atproto/lex-cbor@0.1.13
  - @atproto/lex-client@0.7.5
  - @atproto/lex-schema@0.4.2
  - @atproto/space@0.1.2

## 0.1.2

### Patch Changes

- Updated dependencies []:
  - @atproto/lex-client@0.7.4
  - @atproto-labs/did-resolver@0.4.1

## 0.1.1

### Patch Changes

- Updated dependencies [[`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb)]:
  - @atproto/lex-data@0.1.12
  - @atproto/lex-cbor@0.1.12
  - @atproto/lex-client@0.7.3
  - @atproto/lex-schema@0.4.1
  - @atproto/space@0.1.1

## 0.1.0

### Minor Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `@atproto/lex-space`, to read and write [permissioned spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data) with `@atproto/lex`.
  
  - `SpaceReader` reads a space with space credentials, obtained and renewed through a `DelegationTokenProvider` (and a `ClientAttestationProvider` for spaces restricted to specific apps). It reads the writer set (`writers()`), records (`records()`, `list()`, `listAll()`, `getRecord()`, `allRecords()`), repos (`getRepo()`, `listRepoOps()`, `syncRepo()`, `pullRepo()`) and blobs, verifying what it reads. Records are flagged `valid` when they match the space type's schema of their collection. On a server, give it an SSRF-protected `fetch`: the hosts it contacts are named by DID documents.
  - `SpaceClient` extends it for an authenticated agent: `SpaceClient.openSpace()`, `SpaceClient.createSpace()`, typed writes of the space type's collections (`create()`, `put()`, `delete()`, `applyWrites()`), validated against its schemas, and lower level writes (`createRecord()`, …) of any collection.
  - `SpaceManager` manages a space's lifecycle and policy, with a `SpacePolicyManager` for each baseline policy (`PersonalspacePolicyManager`, `MemberspacePolicyManager`, `ManagedspacePolicyManager`).
  - `listSpaces()` lists the spaces the user holds a repo in or is the authority of.

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/crypto@0.5.9
  - @atproto/did@0.5.7
  - @atproto-labs/did-resolver@0.4.0
  - @atproto/lex-schema@0.4.0
  - @atproto/space@0.1.0
  - @atproto/syntax@0.8.0
  - @atproto/lex-client@0.7.2
