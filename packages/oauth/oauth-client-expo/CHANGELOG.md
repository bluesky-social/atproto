# @atproto/oauth-client-expo

## 0.3.2

### Patch Changes

- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12)]:
  - @atproto/oauth-client@0.12.0
  - @atproto/oauth-client-browser@0.6.2

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.11.1
  - @atproto/oauth-client-browser@0.6.1

## 0.3.0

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

- Updated dependencies [[`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto/oauth-client@0.11.0
  - @atproto/oauth-client-browser@0.6.0

## 0.2.20

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.10.2
  - @atproto/oauth-client-browser@0.5.22

## 0.2.19

### Patch Changes

- Updated dependencies [[`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e)]:
  - @atproto/oauth-client@0.10.1
  - @atproto/oauth-client-browser@0.5.21

## 0.2.18

### Patch Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Implement `deriveJwkThumbprint()` on the native DPoP key (`sha256` only).
- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/oauth-client@0.10.0
  - @atproto/oauth-client-browser@0.5.20

## 0.2.17

### Patch Changes

- [#5978](https://github.com/bluesky-social/atproto/pull/5978) [`665c90c`](https://github.com/bluesky-social/atproto/commit/665c90c82545af323d9334a480074b31eb5d51d7) Thanks [@Till3005](https://github.com/Till3005)! - Fix `ExpoOAuthClient` failing to resolve in Metro by importing `./expo-oauth-client` without an extension so platform-specific builds (`.native.js`/`.web.js`) are used.

## 0.2.16

### Patch Changes

- Updated dependencies [[`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff)]:
  - @atproto/oauth-client@0.9.8
  - @atproto/oauth-client-browser@0.5.19

## 0.2.15

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.7
  - @atproto/oauth-client-browser@0.5.18

## 0.2.14

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.6
  - @atproto/oauth-client-browser@0.5.17

## 0.2.13

### Patch Changes

- Updated dependencies [[`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7)]:
  - @atproto-labs/simple-store@0.5.2
  - @atproto/oauth-client@0.9.5
  - @atproto/oauth-client-browser@0.5.16

## 0.2.12

### Patch Changes

- Updated dependencies [[`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b)]:
  - @atproto/oauth-client@0.9.4
  - @atproto/oauth-client-browser@0.5.15

## 0.2.11

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.3
  - @atproto/oauth-client-browser@0.5.14

## 0.2.10

### Patch Changes

- Updated dependencies [[`a93db66`](https://github.com/bluesky-social/atproto/commit/a93db663f51405031b9fc12b6f57968a435fddec)]:
  - @atproto/oauth-client@0.9.2
  - @atproto/oauth-client-browser@0.5.13

## 0.2.9

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.9.1
  - @atproto/oauth-client-browser@0.5.12

## 0.2.8

### Patch Changes

- Updated dependencies [[`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b)]:
  - @atproto/oauth-client@0.9.0
  - @atproto/oauth-client-browser@0.5.11

## 0.2.7

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.10
  - @atproto/oauth-client-browser@0.5.10

## 0.2.6

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.9
  - @atproto/oauth-client-browser@0.5.9

## 0.2.5

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.8
  - @atproto/oauth-client-browser@0.5.8

## 0.2.4

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.7
  - @atproto/oauth-client-browser@0.5.7

## 0.2.3

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.6
  - @atproto/oauth-client-browser@0.5.6

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.5
  - @atproto/oauth-client-browser@0.5.5

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.4
  - @atproto/oauth-client-browser@0.5.4

## 0.2.0

### Minor Changes

- [#5371](https://github.com/bluesky-social/atproto/pull/5371) [`c7f39c5`](https://github.com/bluesky-social/atproto/commit/c7f39c527758ffd5b21b896fac494ecf7e69aa37) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking**: `core-js`, `expo-web-browser`, `react-native-mmkv` and `react-native-url-polyfill` are now peer dependencies of `@atproto/oauth-client-expo`. You will need to install them in your project if you are using this package.

### Patch Changes

- [#5371](https://github.com/bluesky-social/atproto/pull/5371) [`c7f39c5`](https://github.com/bluesky-social/atproto/commit/c7f39c527758ffd5b21b896fac494ecf7e69aa37) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update `react-native-mmkv` to version 4

## 0.1.12

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.3
  - @atproto/oauth-client-browser@0.5.3

## 0.1.11

### Patch Changes

- Updated dependencies [[`6a3d607`](https://github.com/bluesky-social/atproto/commit/6a3d6073cb66c527b5b109242049c85c36b9658c)]:
  - @atproto-labs/simple-store@0.5.1
  - @atproto/oauth-client@0.8.2
  - @atproto/oauth-client-browser@0.5.2

## 0.1.10

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.8.1
  - @atproto/oauth-client-browser@0.5.1

## 0.1.9

### Patch Changes

- Updated dependencies [[`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a)]:
  - @atproto/oauth-client@0.8.0
  - @atproto-labs/simple-store@0.5.0
  - @atproto/oauth-client-browser@0.5.0

## 0.1.8

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.7.11
  - @atproto/oauth-client-browser@0.4.9

## 0.1.7

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.7.10
  - @atproto/oauth-client-browser@0.4.8

## 0.1.6

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f)]:
  - @atproto/oauth-client-browser@0.4.7
  - @atproto-labs/simple-store@0.4.4
  - @atproto/oauth-client@0.7.9

## 0.1.5

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.7.8
  - @atproto/oauth-client-browser@0.4.6

## 0.1.4

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- Updated dependencies [[`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto/oauth-client-browser@0.4.5
  - @atproto-labs/simple-store@0.4.3
  - @atproto/oauth-client@0.7.7

## 0.1.3

### Patch Changes

- Updated dependencies [[`8bcba69`](https://github.com/bluesky-social/atproto/commit/8bcba69cf1f02d09e07b51ce091918312029df63)]:
  - @atproto/oauth-client@0.7.6
  - @atproto/oauth-client-browser@0.4.4

## 0.1.2

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7)]:
  - @atproto-labs/simple-store@0.4.2
  - @atproto/oauth-client@0.7.5
  - @atproto/oauth-client-browser@0.4.3

## 0.1.1

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto/oauth-client-browser@0.4.2
  - @atproto-labs/simple-store@0.4.1
  - @atproto/oauth-client@0.7.3

## 0.1.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`affb50c`](https://github.com/bluesky-social/atproto/commit/affb50c040b497a12631df99a6310f8e78cab557), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto/oauth-client@0.7.0
  - @atproto/oauth-client-browser@0.4.0
  - @atproto-labs/simple-store@0.4.0

## 0.0.10

### Patch Changes

- [#4642](https://github.com/bluesky-social/atproto/pull/4642) [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove dependency on `event-target-polyfill`

- Updated dependencies [[`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df), [`a23d132`](https://github.com/bluesky-social/atproto/commit/a23d13268ccfd51a54d21256469b8cb43f7b07df)]:
  - @atproto/oauth-client@0.6.0
  - @atproto/oauth-client-browser@0.3.41

## 0.0.9

### Patch Changes

- [#4606](https://github.com/bluesky-social/atproto/pull/4606) [`78fee14`](https://github.com/bluesky-social/atproto/commit/78fee144ff46ffc4585f318c72eea98e4357ba7b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add iOS specific options on authentication web-view

- [#4606](https://github.com/bluesky-social/atproto/pull/4606) [`78fee14`](https://github.com/bluesky-social/atproto/commit/78fee144ff46ffc4585f318c72eea98e4357ba7b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove dev logs

## 0.0.8

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.14
  - @atproto/oauth-client-browser@0.3.40

## 0.0.7

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.13
  - @atproto/oauth-client-browser@0.3.39

## 0.0.6

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.12
  - @atproto/oauth-client-browser@0.3.38

## 0.0.5

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.11
  - @atproto/oauth-client-browser@0.3.37

## 0.0.4

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.10
  - @atproto/oauth-client-browser@0.3.36

## 0.0.3

### Patch Changes

- Updated dependencies []:
  - @atproto/oauth-client@0.5.9
  - @atproto/oauth-client-browser@0.3.35

## 0.0.2

### Patch Changes

- [#4289](https://github.com/bluesky-social/atproto/pull/4289) [`8ff5ec4ca`](https://github.com/bluesky-social/atproto/commit/8ff5ec4caa9a1f5c1e453a416ba2af22d1ee4f58) Thanks [@matthieusieben](https://github.com/matthieusieben)! - The package now re-exports everything from `@atproto/oauth-client`, avoiding the need to explicitly depend on it.

- [#4300](https://github.com/bluesky-social/atproto/pull/4300) [`1a7bd8c0d`](https://github.com/bluesky-social/atproto/commit/1a7bd8c0d2a5dad5cd035a82f54655470172203d) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove `abortcontroller-polyfill` that was causing "Property 'DOMException' doesn't exist" errors

- [#4300](https://github.com/bluesky-social/atproto/pull/4300) [`1a7bd8c0d`](https://github.com/bluesky-social/atproto/commit/1a7bd8c0d2a5dad5cd035a82f54655470172203d) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Polyfill `core-js/proposals/explicit-resource-management` for web

- Updated dependencies []:
  - @atproto/oauth-client@0.5.8
  - @atproto/oauth-client-browser@0.3.34

## 0.0.1

### Patch Changes

- [#4220](https://github.com/bluesky-social/atproto/pull/4220) [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - OAuthClient SDK for Expo

- Updated dependencies [[`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b), [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b), [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3)]:
  - @atproto/oauth-client-browser@0.3.33
  - @atproto/oauth-client@0.5.7
