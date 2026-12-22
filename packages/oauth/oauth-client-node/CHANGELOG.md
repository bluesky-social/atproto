# @atproto/oauth-client-node

## 0.7.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** the default `safeFetch` of `NodeOAuthClient` only protects against SSRF (it refuses `http:` and private addresses): it follows redirects, allows custom ports, and bounds neither the size nor the duration of responses. It sends requests through its own undici dispatcher, so a global dispatcher or proxy (`setGlobalDispatcher()`, `EnvHttpProxyAgent`) no longer applies to them, unless the app passes its own `safeFetch`. With `allowHttp`, the default `safeFetch` has no SSRF protection either, so that local services (e.g. a PDS on `http://localhost`) can be reached during development.

### Patch Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `createHandleResolverNode()`, `NodeOAuthClient`, `OAuthProvider` and `LexInstaller` create an SSRF-protected `safeFetch` when none is given, and dispose of it with `Symbol.asyncDispose` (`OAuthProvider` with `destroy()` too, and `LexInstaller` through its `LexiconResolver`). The other options of `OAuthProvider` (e.g. `allowHttp`) don't relax the safe fetch it creates.
- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12)]:
  - @atproto-labs/handle-resolver-node@0.3.0
  - @atproto-labs/did-resolver@0.5.0
  - @atproto-labs/fetch-node@0.7.0
  - @atproto/oauth-client@0.12.0

## 0.6.1

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.11.1

## 0.6.0

### Minor Changes

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:**
  
  - `isSigKeyUsage` and `isEncKeyUsage` now also accept private key operations (`sign`; `decrypt`, `unwrapKey`, `deriveKey`, `deriveBits`). Combine them with `isPublicKeyUsage` for the previous behavior. They are now type guards that accept any value, as are the new `isKeyUsage`, `SIG_KEY_USAGE` and `ENC_KEY_USAGE`.
  - `keyUsageSchema`, `publicKeyUsageSchema` and `privateKeyUsageSchema` are removed: use `z.enum()` with `KEY_USAGE`, `PUBLIC_KEY_USAGE` or `PRIVATE_KEY_USAGE`, or the `is*KeyUsage` type guards.
  - `Keyset#signAlgorithms` is removed: it only listed the algorithms of keys with `"use": "sig"`, which private keys cannot have.
  
  Fixes:
  
  - Ed25519 and Ed448 keys without an `"alg"` (such as those made by `JoseKey.generate(['EdDSA'])` or imported from PKCS#8) failed with `Missing "use" Parameter value`. They now support `EdDSA`, and no longer claim `ECDH-ES` algorithms: `jwkAlgorithms()` now goes by the OKP curve, and only gives `ECDH-ES` for `X25519` / `X448` JWKs (which `jwkSchema` does not accept).
  - Keys without an `"alg"` whose `key_ops` only list private operations, such as `["sign"]` (which `JoseKey.fromJWK` sets for a private JWK with `"use": "sig"`), had no algorithm.

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:**
  
  - `Key#isActive()` is removed: `Key#matches()` now also rejects a revoked key (unless `allowRevoked`) and a key outside its `"nbf"` / `"exp"` window. The `ActivityCheckOptions` and `FindKeyOptions` types are removed in favor of `KeyMatchOptions`.
  - The `clockTolerance` of key matching is now in seconds, as in `VerifyOptions` and jose (it was in milliseconds).
  
  Fix `Keyset#verifyJwt()` applying its `clockTolerance` in seconds to the JWT, but in milliseconds to the keys' `"nbf"` / `"exp"`.

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:**
  
  - `Key`, `Keyset`, `JoseKey` and `WebcryptoKey` are no longer generic: a key's `jwk` is a `Jwk`, and a keyset holds `Key`s.
  - The `Key` constructor validates its JWK with `jwkSchema` (once copied as JSON), and throws a `ValidationError` if it is not valid. `Key#jwk` is that validated copy, deeply frozen: unknown and `undefined` members are dropped, and `toJSON()` applies. `Key#publicJwk` (and so every key of `Keyset#publicJwks`) is deeply frozen too.

### Patch Changes

- Updated dependencies [[`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto/jwk@0.9.0
  - @atproto/oauth-client@0.11.0
  - @atproto/jwk-jose@0.3.0
  - @atproto/jwk-webcrypto@0.4.0
  - @atproto-labs/handle-resolver-node@0.2.22
  - @atproto/oauth-types@0.9.1
  - @atproto-labs/did-resolver@0.4.1

## 0.5.25

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.10.2

## 0.5.24

### Patch Changes

- Updated dependencies [[`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`aff3451`](https://github.com/bluesky-social/atproto/commit/aff3451f3199cf985ede07c56159dd8c0d9dc65d)]:
  - @atproto/oauth-client@0.10.1
  - @atproto/oauth-types@0.9.0

## 0.5.23

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.2.21

## 0.5.22

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/jwk@0.8.0
  - @atproto/jwk-jose@0.2.5
  - @atproto/did@0.5.7
  - @atproto-labs/did-resolver@0.4.0
  - @atproto-labs/handle-resolver-node@0.2.20
  - @atproto/oauth-client@0.10.0
  - @atproto/jwk-webcrypto@0.3.5
  - @atproto/oauth-types@0.8.1

## 0.5.21

### Patch Changes

- Updated dependencies [[`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff)]:
  - @atproto/oauth-client@0.9.8
  - @atproto-labs/did-resolver@0.3.15
  - @atproto-labs/handle-resolver-node@0.2.19

## 0.5.20

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.7

## 0.5.19

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.6

## 0.5.18

### Patch Changes

- Updated dependencies [[`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4)]:
  - @atproto-labs/simple-store@0.5.2
  - @atproto/oauth-client@0.9.5
  - @atproto/oauth-types@0.8.0
  - @atproto-labs/did-resolver@0.3.14
  - @atproto-labs/handle-resolver-node@0.2.18

## 0.5.17

### Patch Changes

- Updated dependencies [[`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b)]:
  - @atproto/oauth-client@0.9.4

## 0.5.16

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.3

## 0.5.15

### Patch Changes

- Updated dependencies [[`a93db66`](https://github.com/bluesky-social/atproto/commit/a93db663f51405031b9fc12b6f57968a435fddec)]:
  - @atproto/oauth-client@0.9.2
  - @atproto-labs/did-resolver@0.3.13
  - @atproto-labs/handle-resolver-node@0.2.17

## 0.5.14

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/did-resolver@0.3.12
  - @atproto/oauth-client@0.9.1
  - @atproto-labs/handle-resolver-node@0.2.16

## 0.5.13

### Patch Changes

- Updated dependencies [[`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b), [`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b)]:
  - @atproto-labs/handle-resolver-node@0.2.15
  - @atproto/oauth-client@0.9.0

## 0.5.12

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.2.14

## 0.5.11

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.2.13

## 0.5.10

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/did-resolver@0.3.11
  - @atproto/oauth-client@0.8.10
  - @atproto-labs/handle-resolver-node@0.2.12

## 0.5.9

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.9

## 0.5.8

### Patch Changes

- Updated dependencies [[`5019f55`](https://github.com/bluesky-social/atproto/commit/5019f5537317ee75ad4527db212bc27c3085fe67)]:
  - @atproto/did@0.5.6
  - @atproto-labs/did-resolver@0.3.10
  - @atproto-labs/handle-resolver-node@0.2.11
  - @atproto/oauth-client@0.8.8
  - @atproto/oauth-types@0.7.7

## 0.5.7

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.2.10
  - @atproto-labs/did-resolver@0.3.9
  - @atproto/oauth-client@0.8.7

## 0.5.6

### Patch Changes

- Updated dependencies [[`fe4087e`](https://github.com/bluesky-social/atproto/commit/fe4087ecb7a7cc53c7081c9f97d49121e5251c36)]:
  - @atproto/did@0.5.5
  - @atproto-labs/did-resolver@0.3.8
  - @atproto-labs/handle-resolver-node@0.2.9
  - @atproto/oauth-client@0.8.6
  - @atproto/oauth-types@0.7.6

## 0.5.5

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.5

## 0.5.4

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.4

## 0.5.3

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.3

## 0.5.2

### Patch Changes

- Updated dependencies [[`6a3d607`](https://github.com/bluesky-social/atproto/commit/6a3d6073cb66c527b5b109242049c85c36b9658c)]:
  - @atproto-labs/simple-store@0.5.1
  - @atproto/oauth-client@0.8.2
  - @atproto-labs/handle-resolver-node@0.2.8
  - @atproto-labs/did-resolver@0.3.7

## 0.5.1

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.1

## 0.5.0

### Minor Changes

- [#5266](https://github.com/bluesky-social/atproto/pull/5266) [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **BREAKING:** The session hooks exposed on `NodeOAuthClientOptions` have been renamed: `onUpdate` → `onSessionUpdated` and `onDelete` → `onSessionDeleted` (following the rename in `@atproto/oauth-client`).

### Patch Changes

- Updated dependencies [[`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a)]:
  - @atproto/oauth-client@0.8.0
  - @atproto-labs/simple-store@0.5.0
  - @atproto-labs/did-resolver@0.3.6
  - @atproto-labs/handle-resolver-node@0.2.7

## 0.4.9

### Patch Changes

- Updated dependencies [[`ce386ee`](https://github.com/bluesky-social/atproto/commit/ce386eed324f813601db57f873fbb3b987492001)]:
  - @atproto-labs/handle-resolver-node@0.2.6
  - @atproto/oauth-client@0.7.11

## 0.4.8

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.7.10

## 0.4.7

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f)]:
  - @atproto-labs/handle-resolver-node@0.2.5
  - @atproto-labs/did-resolver@0.3.5
  - @atproto-labs/simple-store@0.4.4
  - @atproto/jwk-webcrypto@0.3.4
  - @atproto/oauth-client@0.7.9
  - @atproto/oauth-types@0.7.5
  - @atproto/jwk-jose@0.2.4
  - @atproto/jwk@0.7.4
  - @atproto/did@0.5.4

## 0.4.6

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.7.8

## 0.4.5

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Build with `noImplicitAny` enabled

- Updated dependencies [[`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto-labs/handle-resolver-node@0.2.4
  - @atproto-labs/did-resolver@0.3.4
  - @atproto-labs/simple-store@0.4.3
  - @atproto/jwk-webcrypto@0.3.3
  - @atproto/oauth-client@0.7.7
  - @atproto/oauth-types@0.7.4
  - @atproto/jwk-jose@0.2.3
  - @atproto/jwk@0.7.3
  - @atproto/did@0.5.3

## 0.4.4

### Patch Changes

- Updated dependencies [[`8bcba69`](https://github.com/bluesky-social/atproto/commit/8bcba69cf1f02d09e07b51ce091918312029df63)]:
  - @atproto/oauth-client@0.7.6

## 0.4.3

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7)]:
  - @atproto/did@0.5.2
  - @atproto-labs/did-resolver@0.3.3
  - @atproto-labs/handle-resolver-node@0.2.3
  - @atproto-labs/simple-store@0.4.2
  - @atproto/jwk@0.7.2
  - @atproto/jwk-jose@0.2.2
  - @atproto/jwk-webcrypto@0.3.2
  - @atproto/oauth-client@0.7.5
  - @atproto/oauth-types@0.7.3

## 0.4.2

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto-labs/handle-resolver-node@0.2.2
  - @atproto-labs/did-resolver@0.3.2
  - @atproto-labs/simple-store@0.4.1
  - @atproto/jwk-webcrypto@0.3.1
  - @atproto/oauth-client@0.7.3
  - @atproto/oauth-types@0.7.2
  - @atproto/jwk-jose@0.2.1
  - @atproto/jwk@0.7.1
  - @atproto/did@0.5.1

## 0.4.1

### Patch Changes

- Updated dependencies [[`622d365`](https://github.com/bluesky-social/atproto/commit/622d365aeb240133f40763a3b1c43981112837fc)]:
  - @atproto/did@0.5.0
  - @atproto-labs/did-resolver@0.3.1
  - @atproto-labs/handle-resolver-node@0.2.1
  - @atproto/oauth-client@0.7.2
  - @atproto/oauth-types@0.7.1

## 0.4.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`affb50c`](https://github.com/bluesky-social/atproto/commit/affb50c040b497a12631df99a6310f8e78cab557), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto/did@0.4.0
  - @atproto/jwk@0.7.0
  - @atproto/jwk-jose@0.2.0
  - @atproto/jwk-webcrypto@0.3.0
  - @atproto/oauth-client@0.7.0
  - @atproto/oauth-types@0.7.0
  - @atproto-labs/did-resolver@0.3.0
  - @atproto-labs/handle-resolver-node@0.2.0
  - @atproto-labs/simple-store@0.4.0

## 0.3.17

### Patch Changes

- Updated dependencies [[`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df)]:
  - @atproto/oauth-client@0.6.0

## 0.3.16

### Patch Changes

- Updated dependencies [[`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e), [`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e)]:
  - @atproto/did@0.3.0
  - @atproto-labs/did-resolver@0.2.6
  - @atproto-labs/handle-resolver-node@0.1.25
  - @atproto/oauth-client@0.5.14
  - @atproto/oauth-types@0.6.2

## 0.3.15

### Patch Changes

- Updated dependencies [[`2f78893`](https://github.com/bluesky-social/atproto/commit/2f78893ace3bbf14d4bac36837820ddb46658c98)]:
  - @atproto/did@0.2.4
  - @atproto/oauth-client@0.5.13
  - @atproto-labs/did-resolver@0.2.5
  - @atproto-labs/handle-resolver-node@0.1.24
  - @atproto/oauth-types@0.6.1

## 0.3.14

### Patch Changes

- Updated dependencies [[`95ef3c2`](https://github.com/bluesky-social/atproto/commit/95ef3c24e8072e9d49412950b033cb8607764ee0), [`5d8e7a6`](https://github.com/bluesky-social/atproto/commit/5d8e7a6588fc9e57e15d83d47bb45103205e3e41)]:
  - @atproto/oauth-types@0.6.0
  - @atproto/oauth-client@0.5.12

## 0.3.13

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.11

## 0.3.12

### Patch Changes

- Updated dependencies [[`8012627`](https://github.com/bluesky-social/atproto/commit/8012627a1226cb2f1c753385ad2497b6b43ffd2e), [`d396de0`](https://github.com/bluesky-social/atproto/commit/d396de016d1d55d08cfad1dabd3ffd9eaeea76ea)]:
  - @atproto/did@0.2.3
  - @atproto-labs/did-resolver@0.2.4
  - @atproto-labs/handle-resolver-node@0.1.23
  - @atproto/oauth-client@0.5.10
  - @atproto/oauth-types@0.5.2

## 0.3.11

### Patch Changes

- Updated dependencies [[`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7)]:
  - @atproto-labs/did-resolver@0.2.3
  - @atproto/did@0.2.2
  - @atproto/oauth-client@0.5.9
  - @atproto-labs/handle-resolver-node@0.1.22
  - @atproto/oauth-types@0.5.1

## 0.3.10

### Patch Changes

- Updated dependencies [[`8ff5ec4ca`](https://github.com/bluesky-social/atproto/commit/8ff5ec4caa9a1f5c1e453a416ba2af22d1ee4f58), [`8ff5ec4ca`](https://github.com/bluesky-social/atproto/commit/8ff5ec4caa9a1f5c1e453a416ba2af22d1ee4f58), [`8ff5ec4ca`](https://github.com/bluesky-social/atproto/commit/8ff5ec4caa9a1f5c1e453a416ba2af22d1ee4f58)]:
  - @atproto/oauth-types@0.5.0
  - @atproto/oauth-client@0.5.8
  - @atproto-labs/handle-resolver-node@0.1.21

## 0.3.9

### Patch Changes

- Updated dependencies [[`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b), [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815), [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815), [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3)]:
  - @atproto/oauth-types@0.4.2
  - @atproto/oauth-client@0.5.7
  - @atproto/jwk@0.6.0
  - @atproto/jwk-webcrypto@0.2.0
  - @atproto/did@0.2.1
  - @atproto/jwk-jose@0.1.11
  - @atproto-labs/did-resolver@0.2.2
  - @atproto-labs/handle-resolver-node@0.1.20

## 0.3.8

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.6

## 0.3.7

### Patch Changes

- Updated dependencies [[`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`86c4699da`](https://github.com/bluesky-social/atproto/commit/86c4699da8cf184c251e58c0a3a2612dd676f0ea), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d)]:
  - @atproto/did@0.2.0
  - @atproto-labs/simple-store@0.3.0
  - @atproto/oauth-client@0.5.5
  - @atproto-labs/did-resolver@0.2.1
  - @atproto-labs/handle-resolver-node@0.1.19

## 0.3.6

### Patch Changes

- [#4139](https://github.com/bluesky-social/atproto/pull/4139) [`6231c8730`](https://github.com/bluesky-social/atproto/commit/6231c8730adb3a4c17dec417e5332b2be61070e5) Thanks [@ThisIsMissEm](https://github.com/ThisIsMissEm)! - Fix support for multiple redirect URIs in `@atproto/oauth-client`

  Previously the callback method assumed a singular `redirect_uris` value, and enforced only performing the callback with the first registered redirect URI. This change allows passing the actual redirect URI to the `callback` method, much like the `authorize` method supports.

- Updated dependencies [[`6231c8730`](https://github.com/bluesky-social/atproto/commit/6231c8730adb3a4c17dec417e5332b2be61070e5)]:
  - @atproto/oauth-client@0.5.4

## 0.3.5

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.3

## 0.3.4

### Patch Changes

- Updated dependencies [[`8a88e2c15`](https://github.com/bluesky-social/atproto/commit/8a88e2c15451f5e8239400eeb277ad31d178b8e6), [`8a88e2c15`](https://github.com/bluesky-social/atproto/commit/8a88e2c15451f5e8239400eeb277ad31d178b8e6)]:
  - @atproto/jwk@0.5.0
  - @atproto/jwk-jose@0.1.10
  - @atproto/jwk-webcrypto@0.1.10
  - @atproto/oauth-client@0.5.2
  - @atproto/oauth-types@0.4.1

## 0.3.3

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.1

## 0.3.2

### Patch Changes

- Updated dependencies [[`4c2d49917`](https://github.com/bluesky-social/atproto/commit/4c2d499178c61eb8a9d7f658e89fe68fa07f81e7), [`4c2d49917`](https://github.com/bluesky-social/atproto/commit/4c2d499178c61eb8a9d7f658e89fe68fa07f81e7), [`3a1e010e1`](https://github.com/bluesky-social/atproto/commit/3a1e010e148476bfdc0028c37cafbce85a46605a), [`3a1e010e1`](https://github.com/bluesky-social/atproto/commit/3a1e010e148476bfdc0028c37cafbce85a46605a)]:
  - @atproto/oauth-client@0.5.0
  - @atproto/oauth-types@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.18
  - @atproto/oauth-client@0.4.2

## 0.3.0

### Minor Changes

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove `NodeOAuthClient.fromClientId`

### Patch Changes

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Re-export all types & utilities needed to instantiate an OAuth client

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow passing custom `handleResolver` option

- Updated dependencies [[`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee), [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee), [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee), [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee), [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee)]:
  - @atproto/oauth-client@0.4.1
  - @atproto-labs/did-resolver@0.2.0
  - @atproto/jwk@0.4.0
  - @atproto-labs/handle-resolver-node@0.1.17
  - @atproto/jwk-jose@0.1.9
  - @atproto/jwk-webcrypto@0.1.9
  - @atproto/oauth-types@0.3.1

## 0.2.24

### Patch Changes

- [#3847](https://github.com/bluesky-social/atproto/pull/3847) [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Minor typing change

- Updated dependencies [[`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6), [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6)]:
  - @atproto/oauth-types@0.3.0
  - @atproto/oauth-client@0.4.0
  - @atproto/jwk@0.3.0
  - @atproto/jwk-jose@0.1.8
  - @atproto/jwk-webcrypto@0.1.8

## 0.2.23

### Patch Changes

- Updated dependencies [[`192f3ab89`](https://github.com/bluesky-social/atproto/commit/192f3ab89c943216683541f42cc1332e9c305eee), [`4e96e2c7b`](https://github.com/bluesky-social/atproto/commit/4e96e2c7b7cc0231607d3065c95704069c4ca2a2)]:
  - @atproto/oauth-client@0.3.22

## 0.2.22

### Patch Changes

- Updated dependencies [[`cd4bed3c9`](https://github.com/bluesky-social/atproto/commit/cd4bed3c9e68878c3f79620fe19f6994ebcb932e)]:
  - @atproto/oauth-client@0.3.21

## 0.2.21

### Patch Changes

- Updated dependencies [[`3fa2ee3b6`](https://github.com/bluesky-social/atproto/commit/3fa2ee3b6a382709b10921da53e69a901bccbb05), [`a3b24ca77`](https://github.com/bluesky-social/atproto/commit/a3b24ca77ca24ac19b17cf9ee2a5ca9612ccf96c), [`a3b24ca77`](https://github.com/bluesky-social/atproto/commit/a3b24ca77ca24ac19b17cf9ee2a5ca9612ccf96c)]:
  - @atproto/jwk@0.2.0
  - @atproto/oauth-types@0.2.8
  - @atproto/oauth-client@0.3.20
  - @atproto/jwk-jose@0.1.7
  - @atproto/jwk-webcrypto@0.1.7

## 0.2.20

### Patch Changes

- Updated dependencies [[`a03f0b906`](https://github.com/bluesky-social/atproto/commit/a03f0b906b108f8c766a5700f0d68b55748f23bd)]:
  - @atproto/oauth-client@0.3.19

## 0.2.19

### Patch Changes

- Updated dependencies [[`36d0d370c`](https://github.com/bluesky-social/atproto/commit/36d0d370c24498f74c243ebfb01564e5050c672d)]:
  - @atproto/oauth-client@0.3.18

## 0.2.18

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.16
  - @atproto-labs/did-resolver@0.1.13
  - @atproto/oauth-client@0.3.17

## 0.2.17

### Patch Changes

- Updated dependencies [[`a48b093f0`](https://github.com/bluesky-social/atproto/commit/a48b093f0ba3cf67b7abc50d309afcb336d8ead8)]:
  - @atproto/oauth-types@0.2.7
  - @atproto/oauth-client@0.3.16

## 0.2.16

### Patch Changes

- Updated dependencies [[`0d77d1b55`](https://github.com/bluesky-social/atproto/commit/0d77d1b550a58117aee8f7f1e2be24d255ade9e4), [`30f9b6690`](https://github.com/bluesky-social/atproto/commit/30f9b6690e0e2c5810772e94e631322b9d89c65a), [`30f9b6690`](https://github.com/bluesky-social/atproto/commit/30f9b6690e0e2c5810772e94e631322b9d89c65a), [`0d77d1b55`](https://github.com/bluesky-social/atproto/commit/0d77d1b550a58117aee8f7f1e2be24d255ade9e4)]:
  - @atproto-labs/simple-store@0.2.0
  - @atproto/oauth-types@0.2.6
  - @atproto-labs/did-resolver@0.1.12
  - @atproto/oauth-client@0.3.15
  - @atproto-labs/handle-resolver-node@0.1.15

## 0.2.15

### Patch Changes

- Updated dependencies [[`371e04aad`](https://github.com/bluesky-social/atproto/commit/371e04aad2a3e8ae3fe185ce15fc8eb051cab78e), [`26a077716`](https://github.com/bluesky-social/atproto/commit/26a07771673bf1090a61efb7c970235f0b2509fc)]:
  - @atproto/oauth-types@0.2.5
  - @atproto/jwk@0.1.5
  - @atproto/oauth-client@0.3.14
  - @atproto/jwk-jose@0.1.6
  - @atproto/jwk-webcrypto@0.1.6

## 0.2.14

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.3.13

## 0.2.13

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.3.12

## 0.2.12

### Patch Changes

- Updated dependencies [[`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29), [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29)]:
  - @atproto/oauth-types@0.2.4
  - @atproto/jwk@0.1.4
  - @atproto/oauth-client@0.3.11
  - @atproto-labs/did-resolver@0.1.11
  - @atproto/jwk-jose@0.1.5
  - @atproto/jwk-webcrypto@0.1.5
  - @atproto-labs/handle-resolver-node@0.1.14

## 0.2.11

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.3.10

## 0.2.10

### Patch Changes

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Apply new linting rules regarding import order

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update NodeJS engine requirement to >=18.7.0

- Updated dependencies [[`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd), [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd), [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd)]:
  - @atproto-labs/handle-resolver-node@0.1.13
  - @atproto-labs/did-resolver@0.1.10
  - @atproto-labs/simple-store@0.1.2
  - @atproto/jwk-webcrypto@0.1.4
  - @atproto/oauth-client@0.3.9
  - @atproto/oauth-types@0.2.3
  - @atproto/jwk-jose@0.1.4
  - @atproto/jwk@0.1.3
  - @atproto/did@0.1.5

## 0.2.9

### Patch Changes

- Updated dependencies [[`cc2a1222b`](https://github.com/bluesky-social/atproto/commit/cc2a1222bd2b8ddd70d70dad174c1c63246a2d87), [`cc2a1222b`](https://github.com/bluesky-social/atproto/commit/cc2a1222bd2b8ddd70d70dad174c1c63246a2d87)]:
  - @atproto-labs/did-resolver@0.1.9
  - @atproto/did@0.1.4
  - @atproto/oauth-client@0.3.8
  - @atproto-labs/handle-resolver-node@0.1.12

## 0.2.8

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.11

## 0.2.7

### Patch Changes

- Updated dependencies [[`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0), [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0), [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0), [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0), [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0)]:
  - @atproto/jwk@0.1.2
  - @atproto/jwk-jose@0.1.3
  - @atproto/jwk-webcrypto@0.1.3
  - @atproto/oauth-client@0.3.7
  - @atproto/oauth-types@0.2.2
  - @atproto-labs/did-resolver@0.1.8
  - @atproto-labs/handle-resolver-node@0.1.10

## 0.2.6

### Patch Changes

- Updated dependencies [[`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99)]:
  - @atproto-labs/did-resolver@0.1.7
  - @atproto/oauth-client@0.3.6

## 0.2.5

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.9
  - @atproto/oauth-client@0.3.5

## 0.2.4

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.3.4

## 0.2.3

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/did-resolver@0.1.6
  - @atproto/oauth-client@0.3.3
  - @atproto-labs/handle-resolver-node@0.1.8

## 0.2.2

### Patch Changes

- Updated dependencies [[`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3)]:
  - @atproto/oauth-types@0.2.1
  - @atproto/oauth-client@0.3.2

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.3.1

## 0.2.0

### Minor Changes

- [#2871](https://github.com/bluesky-social/atproto/pull/2871) [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use `"auto"` instead of `undefined` to descibe the refresh mechanism to use in various methods.

### Patch Changes

- [#2874](https://github.com/bluesky-social/atproto/pull/2874) [`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bugfix: Prevent accidental override of `NodeOAuthClient` constructor options

- Updated dependencies [[`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf), [`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`7f26b1765`](https://github.com/bluesky-social/atproto/commit/7f26b176526b9856a8f61faca6f065f0afd43abf)]:
  - @atproto/oauth-client@0.3.0
  - @atproto/oauth-types@0.2.0
  - @atproto-labs/did-resolver@0.1.5
  - @atproto/did@0.1.3
  - @atproto-labs/handle-resolver-node@0.1.7

## 0.1.4

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.6

## 0.1.3

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/handle-resolver-node@0.1.5

## 0.1.2

### Patch Changes

- Updated dependencies [[`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8), [`ed325d863`](https://github.com/bluesky-social/atproto/commit/ed325d863ce8ea5986c5a45c3188aaa35288b7a8)]:
  - @atproto/oauth-types@0.1.5
  - @atproto/oauth-client@0.2.2
  - @atproto-labs/handle-resolver-node@0.1.4
  - @atproto-labs/did-resolver@0.1.4

## 0.1.1

### Patch Changes

- Updated dependencies [[`cb4abbb67`](https://github.com/bluesky-social/atproto/commit/cb4abbb673c69a8a89b49dca5c038f3da2153c6c), [`cb4abbb67`](https://github.com/bluesky-social/atproto/commit/cb4abbb673c69a8a89b49dca5c038f3da2153c6c), [`cb4abbb67`](https://github.com/bluesky-social/atproto/commit/cb4abbb673c69a8a89b49dca5c038f3da2153c6c)]:
  - @atproto/did@0.1.2
  - @atproto-labs/did-resolver@0.1.3
  - @atproto-labs/handle-resolver-node@0.1.3
  - @atproto/oauth-client@0.2.1

## 0.1.0

### Minor Changes

- [#2714](https://github.com/bluesky-social/atproto/pull/2714) [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - The `OAuthClient` (and runtime specific sub-classes) no longer return @atproto/api `Agent` instances. Instead, they return `OAuthSession` instances that can be used to instantiate the `Agent` class.

- [#2734](https://github.com/bluesky-social/atproto/pull/2734) [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove "openid" compatibility. The reason is that although we were technically "openid" compatible, ATProto identifiers are distributed identifiers. When a client relies on OpenID to authenticate users, it will use the auth provider in combination with the identifier to uniquely identify the user. Since ATProto identifiers are meant to be able to move from one provider to the other, OpenID compatibility could break authentication after a user was migrated to a different provider.

  The way OpenID compliant clients would adapt to this particularity would typically be to remove the provider + identifier combination and use the identifier alone. While this is indeed the right way to handle ATProto identifiers, it requires more work to avoid impersonation. In particular, when obtaining a user identifier, the client **must** verify that the issuer of the identity token is indeed the server responsible for that user. This mechanism being not enforced by the OpenID standard, OpenID compatibility could lead to security issues. For this reason, we decided to remove OpenID compatibility from the OAuth provider.

  Note that a trusted central authority could still offer OpenID compatibility by relying on ATProto's regular OAuth flow under the hood. This capability is out of the scope of this library.

### Patch Changes

- [#2714](https://github.com/bluesky-social/atproto/pull/2714) [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove un-necessary dev dependency

- Updated dependencies [[`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c)]:
  - @atproto/oauth-client@0.2.0
  - @atproto/oauth-types@0.1.4

## 0.0.7

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.1.7

## 0.0.6

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.1.6

## 0.0.5

### Patch Changes

- Updated dependencies [[`35a126429`](https://github.com/bluesky-social/atproto/commit/35a1264297bc22acaa6e5ed3f4aed8c351be8bbb), [`35a126429`](https://github.com/bluesky-social/atproto/commit/35a1264297bc22acaa6e5ed3f4aed8c351be8bbb), [`35a126429`](https://github.com/bluesky-social/atproto/commit/35a1264297bc22acaa6e5ed3f4aed8c351be8bbb), [`3ebcd4e61`](https://github.com/bluesky-social/atproto/commit/3ebcd4e6161291d3649d7f8a9c5ee4ac26d590a2), [`35a126429`](https://github.com/bluesky-social/atproto/commit/35a1264297bc22acaa6e5ed3f4aed8c351be8bbb)]:
  - @atproto/oauth-client@0.1.5
  - @atproto/oauth-types@0.1.3

## 0.0.4

### Patch Changes

- Updated dependencies [[`04112783d`](https://github.com/bluesky-social/atproto/commit/04112783db17f865c9e2b673190f77dd0b7461e3)]:
  - @atproto/oauth-client@0.1.4

## 0.0.3

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.1.3

## 0.0.2

### Patch Changes

- [#2483](https://github.com/bluesky-social/atproto/pull/2483) [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Better implement aptroto OAuth spec

- Updated dependencies [[`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd), [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd), [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd), [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd)]:
  - @atproto/oauth-client@0.1.2
  - @atproto/jwk-jose@0.1.2
  - @atproto/oauth-types@0.1.2
  - @atproto/did@0.1.1
  - @atproto/jwk-webcrypto@0.1.2
  - @atproto-labs/handle-resolver-node@0.1.2
  - @atproto-labs/did-resolver@0.1.2

## 0.0.1

### Patch Changes

- [#2633](https://github.com/bluesky-social/atproto/pull/2633) [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Create NodeJS OAuth SDK

- [#2633](https://github.com/bluesky-social/atproto/pull/2633) [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add event emitting capability to OAuthClient

- Updated dependencies [[`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10)]:
  - @atproto/oauth-types@0.1.1
  - @atproto/jwk-jose@0.1.1
  - @atproto/jwk@0.1.1
  - @atproto-labs/handle-resolver-node@0.1.1
  - @atproto-labs/did-resolver@0.1.1
  - @atproto-labs/simple-store@0.1.1
  - @atproto/oauth-client@0.1.1
  - @atproto/jwk-webcrypto@0.1.1
