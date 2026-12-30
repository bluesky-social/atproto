# @atproto/jwk

## 0.9.0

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

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix `Key` and `Keyset` getters that were meant to be cached but were recomputed on every access, and no longer add enumerable `"get …"` properties to their instances.

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove the `multiformats` dependency, decoding JWT segments with `Uint8Array.fromBase64()` where available.

- [#6148](https://github.com/bluesky-social/atproto/pull/6148) [`f31db2d`](https://github.com/bluesky-social/atproto/commit/f31db2d0d2abb54afbb802897aa2fe6a79c30ac7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix `Key.publicJwk` and `Keyset.publicJwks` exposing the private members of RSA keys other than `d` (`p`, `q`, `dp`, `dq`, `qi`, `oth`). Public JWKs are now built from a list of public members (`pickPublicMembers`), and `isPrivateJwk` / `isPublicJwk` check every private JWK member, including `priv` of ML-DSA (`AKP`) keys.
  
  **Rotate RSA keys whose public JWK was published with an earlier version** (an OAuth client's `jwks` or `jwks_uri`): it holds their prime factors. `jwkPubSchema` now rejects such a JWK, and `jwksPubSchema` ignores it, so a client that still publishes one can no longer authenticate with that key, and client metadata embedding one fails validation (`Missing or inactive key`).

## 0.8.0

### Minor Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `Key#deriveJwkThumbprint(digestAlgorithm?)`, which computes the key's RFC 7638 JWK thumbprint (base64url-encoded, `sha256` by default). The method is abstract on `Key`, so custom `Key` subclasses must now implement it; `JoseKey` (and `WebcryptoKey`, which extends it) does.

### Patch Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `extractJktComponents(jwk)`, which returns the members of a JWK that its RFC 7638 thumbprint is computed over (e.g. `crv`, `kty`, `x` and `y` for an EC key), in the lexicographic order the thumbprint's JSON serialization requires. It throws a `TypeError` for an unsupported `kty`.

## 0.7.4

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

## 0.7.3

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

## 0.7.2

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

## 0.7.1

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

## 0.7.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

## 0.6.0

### Minor Changes

- [#4103](https://github.com/bluesky-social/atproto/pull/4103) [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update key matching algorithm to support `key_ops`

- [#4103](https://github.com/bluesky-social/atproto/pull/4103) [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Only allow `"use"` claims in public jwk

### Patch Changes

- [#4103](https://github.com/bluesky-social/atproto/pull/4103) [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Silently ignore invalid JWKs from JSON Web Key Set (as per spec)

- [#4220](https://github.com/bluesky-social/atproto/pull/4220) [`fefe70126`](https://github.com/bluesky-social/atproto/commit/fefe70126d0ea82507ac750f669b3478290f186b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make the `jwk` property of `Key` instances public

- [#4103](https://github.com/bluesky-social/atproto/pull/4103) [`f560cf226`](https://github.com/bluesky-social/atproto/commit/f560cf2266715666ce5852ab095fcfb3876ae815) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Avoid using `revoked` and inactive keys from JWK sets

## 0.5.0

### Minor Changes

- [#4101](https://github.com/bluesky-social/atproto/pull/4101) [`8a88e2c15`](https://github.com/bluesky-social/atproto/commit/8a88e2c15451f5e8239400eeb277ad31d178b8e6) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Prevent inconsistent use of `use` and `key_ops` in JWK

### Patch Changes

- [#4101](https://github.com/bluesky-social/atproto/pull/4101) [`8a88e2c15`](https://github.com/bluesky-social/atproto/commit/8a88e2c15451f5e8239400eeb277ad31d178b8e6) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove requirement for JWK to define either `use` or `key_ops`.

## 0.4.0

### Minor Changes

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove export of internal utilities

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Return object instead of array as result of `findPrivateKey`

### Patch Changes

- [#3976](https://github.com/bluesky-social/atproto/pull/3976) [`90b4775fc`](https://github.com/bluesky-social/atproto/commit/90b4775fc9c6959171bc12b961ce9421cc14d6ee) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `jwkPrivateSchema` to ensure a key is private

## 0.3.0

### Minor Changes

- [#3847](https://github.com/bluesky-social/atproto/pull/3847) [`349b59175`](https://github.com/bluesky-social/atproto/commit/349b59175e82ceb9500ae7c6a9a0b9b6aec9d1b6) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rename `findKey` to `findPrivateKey` to better reflect the method's behavior

## 0.2.0

### Minor Changes

- [#3879](https://github.com/bluesky-social/atproto/pull/3879) [`3fa2ee3b6`](https://github.com/bluesky-social/atproto/commit/3fa2ee3b6a382709b10921da53e69a901bccbb05) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Properly validate JWK `htu` claim by enforcing URL without query or fragment

## 0.1.5

### Patch Changes

- [#3747](https://github.com/bluesky-social/atproto/pull/3747) [`26a077716`](https://github.com/bluesky-social/atproto/commit/26a07771673bf1090a61efb7c970235f0b2509fc) Thanks [@devinivy](https://github.com/devinivy)! - Fix typo in Keyset.findKey error message

## 0.1.4

### Patch Changes

- [#2945](https://github.com/bluesky-social/atproto/pull/2945) [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Properly support locales with 3 chars (Asturian)

## 0.1.3

### Patch Changes

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Apply new linting rules regarding import order

## 0.1.2

### Patch Changes

- [#2879](https://github.com/bluesky-social/atproto/pull/2879) [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Mark jwk key fields as readonly

- [#2879](https://github.com/bluesky-social/atproto/pull/2879) [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove unsafe type casting during JWT verification

- [#2879](https://github.com/bluesky-social/atproto/pull/2879) [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow (passthrough) unknown properties in JWT payload & headers

- [#2879](https://github.com/bluesky-social/atproto/pull/2879) [`2889c7699`](https://github.com/bluesky-social/atproto/commit/2889c76995ce3c569f595ac3c678218e9ce659f0) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Expose ValidationError to allow for proper error handling

## 0.1.1

### Patch Changes

- [#2633](https://github.com/bluesky-social/atproto/pull/2633) [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow build from Parcel

## 0.1.0

### Minor Changes

- [#2482](https://github.com/bluesky-social/atproto/pull/2482) [`a8d6c1123`](https://github.com/bluesky-social/atproto/commit/a8d6c112359f5c4c0cfbe2df63443ed275f2a646) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add OAuth provider capability & support for DPoP signed tokens
