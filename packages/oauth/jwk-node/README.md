# @atproto/jwk-node

The `node:crypto` backend of [`@atproto/jwk`](../jwk): it imports and generates keys, and signs and verifies JWS/JWT with them, on Node.js (≥ 22). It uses no WebCrypto: HMAC and digests stay synchronous, and costly operations run on the libuv threadpool.

Keys are `JwsKey`s of `@atproto/jwk`: use them on their own (`createJwt`, `verifyJwt`) or in a `Keyset`.

## Usage

```ts
import { Keyset } from '@atproto/jwk'
import { generateKey, importKey } from '@atproto/jwk-node'

// A JWK (or its JSON), a PEM key (PKCS#8, SPKI, SEC1) or a KeyObject
const key = importKey(process.env.PRIVATE_JWK!, { kid: 'key-1' })

// The first algorithm of the list this runtime supports
const dpopKey = await generateKey(['ES256', 'Ed25519'])

const keyset = new Keyset([key])
const token = await keyset.createJwt(
  { typ: 'at+jwt' },
  { sub: 'did:plc:alice', exp: Math.floor(Date.now() / 1e3) + 60 },
)
const { payload } = await keyset.verifyJwt(token, {
  typ: 'at+jwt',
  audience: null,
})
```

Raw formats carry their algorithm:

```ts
// An HMAC secret: the caller picks its encoding
importKey({ format: 'raw-secret', key: secretBytes, alg: 'HS256' })

// secp256k1: a SEC1 point (33 or 65 bytes) or a 32-byte scalar, as bytes or hex
importKey({ format: 'secp256k1-public', key: '03…' })
importKey({ format: 'secp256k1-private', key: '1f…' })
```

Peer keys (a DPoP proof's `jwk`, a client's JWKS) are verified through `@atproto/jwk`'s `verifyJwtWithEmbeddedJwk` and `verifyJwtWithJwks`, with `jwkPlatform` from this package. A key imported directly from peer input (`importPublicJwk`, `createSecp256k1PublicKey`) throws `JwkError` like any import: re-wrap it as a `JwtVerifyError`, keeping it as `cause`.

## API

| Export                            | Notes                                                                                                                                                                 |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `importKey(input, options?)`      | Synchronous. `options.kid`, `options.alg` (binds the key; must agree with the input's), `options.allowShortSecret`.                                                   |
| `importPublicJwk(jwk, options?)`  | Synchronous. Rejects any JWK holding a private member (a secret included) before `node:crypto` sees it.                                                               |
| `generateKey(algs, options?)`     | Picks the first supported algorithm of `algs`, and binds the key to it (`alg`), except an Ed25519 key, usable as both `Ed25519` and `EdDSA`. RSA keys have 2048 bits. |
| `getSupportedAlgorithms()`        | Capability, in registry order. Each EC curve, Ed25519 and each ML-DSA level is probed once, on the first call.                                                        |
| `digest(hash, data)`              | Synchronous SHA-256/384/512 (e.g. DPoP `ath`).                                                                                                                        |
| `jwkPlatform`                     | This backend, for `@atproto/jwk`'s untrusted-key verifiers.                                                                                                           |
| `createSecp256k1PublicKey(point)` | A `KeyObject` from a SEC1 point, as bytes or hex: compressed or uncompressed, never hybrid.                                                                           |

Import, generation and digest failures throw `JwkError` (`JwkUnsupportedError` when the runtime lacks the algorithm); a failure inside `node:crypto` is kept as `cause`. Keys throw `@atproto/jwk`'s errors: `JwtCreateError` when signing fails, a `JwtVerifyError` for an invalid token.

## Algorithms

All 18 algorithms of `@atproto/jwk` on Node ≥ 24.7, and all but ML-DSA-44/65/87 on Node 22. HMAC and RSA are always reported; every other algorithm only where `node:crypto` can generate, sign and verify with its key type: ES256K is absent on Bun, Electron and FIPS builds, and Ed25519 and EdDSA with some FIPS providers. ES256K signatures are emitted in low-S form; high-S signatures are accepted.

HMAC secrets must be at least as long as their hash (RFC 7518 §3.2): 32, 48 and 64 bytes for HS256, HS384 and HS512, for every secret input (oct JWK, `raw-secret`, secret `KeyObject`). `allowShortSecret: true` accepts a shorter secret bound to one HS algorithm, for legacy secrets only.

A private JWK with a legacy `use` is read as `key_ops: ['sign']`, with one process warning (`ATPROTO_JWK_PRIVATE_USE`).

## Event loop or threadpool

An operation runs synchronously when it costs at most ~30 µs on every measured platform, and on the libuv threadpool (the callback form of `node:crypto`) otherwise:

| Algorithm       | Sign | Verify                                                                                  |
| --------------- | ---- | --------------------------------------------------------------------------------------- |
| HS256/384/512   | sync | sync                                                                                    |
| ES256           | sync | pool (42–55 µs)                                                                         |
| ES384, ES512    | pool | pool (0.4–1.3 ms)                                                                       |
| ES256K          | pool | pool                                                                                    |
| RS\*, PS\*      | pool | sync for a 2048-bit modulus (~15 µs); pool above (3072 bits: ~26 µs, 4096 bits: ~45 µs) |
| Ed25519, EdDSA  | sync | pool                                                                                    |
| ML-DSA-44/65/87 | pool | pool                                                                                    |

Key generation always runs on the threadpool; digests and key imports are synchronous. An imported key builds its `KeyObject`s once (up to ~1.2 ms for an ES512 private key): callers that import per request should cache the key.
