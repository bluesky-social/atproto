# @atproto/jwk

Platform-independent JSON Web Key (JWK) and JWS/JWT library for atproto OAuth: JWK schemas, the JWS algorithm registry and its negotiation, keys and keysets, compact JWS parsing, JWT claims validation, verification with untrusted keys, and errors.

It does no cryptography itself. Keys come from a backend:

- [`@atproto/jwk-node`](../jwk-node) on Node.js (`node:crypto`);
- [`@atproto/jwk-webcrypto`](../jwk-webcrypto) wherever `crypto.subtle` is available (browsers, Deno, Cloudflare Workers).

## Usage

### Own keys

```ts
import { Keyset } from '@atproto/jwk'
import { importKey } from '@atproto/jwk-node'

const keyset = new Keyset([
  importKey(process.env.PRIVATE_JWK!, { kid: 'key-1' }),
])

const token = await keyset.createJwt(
  { typ: 'at+jwt' },
  {
    sub: 'did:plc:alice',
    aud: 'did:web:api.example.com',
    exp: Math.floor(Date.now() / 1e3) + 60,
  },
)

const { payload, key } = await keyset.verifyJwt(token, {
  typ: 'at+jwt',
  audience: 'did:web:api.example.com',
})
```

`typ` and `audience` are required (`audience: null` opts out explicitly). `exp` is required unless `maxTokenAge` is set. Serialize keys with `key.privateJwk`: `JSON.stringify(key)` gives the public JWK.

### Peer keys

A key a peer controls (a DPoP proof's `jwk`, a client's JWKS) is verified through these functions, never imported by hand. `algorithms` is required, and never symmetric:

```ts
import { verifyJwtWithEmbeddedJwk, verifyJwtWithJwks } from '@atproto/jwk'
import { jwkPlatform } from '@atproto/jwk-node'

const { payload, jkt } = await verifyJwtWithEmbeddedJwk(proof, {
  platform: jwkPlatform,
  typ: 'dpop+jwt',
  algorithms: ['ES256', 'Ed25519', 'EdDSA'],
  maxTokenAge: 10,
  requiredClaims: ['jti', 'htm', 'htu'],
})

const { key } = await verifyJwtWithJwks(assertion, clientJwks, {
  platform: jwkPlatform,
  typ: [null, 'client-authentication+jwt'],
  audience: { sole: issuer },
  algorithms: ['ES256'],
  requireKid: true,
})
```

Every verifier returns `acceptableUntil`, the first epoch second at which the token is rejected: use it as the replay-cache TTL, never the raw `exp`.

### Unverified decoding

`decodeJwtUnverified` decodes a token without checking its signature, for routing and logging only. Its syntax checks are those of verification: canonical base64url, strict UTF-8, JSON objects without duplicate members, 32 KiB at most by default. `decodeJwtHeaderUnverified` checks the token as strictly but decodes only its header.

## Algorithms

`JWS_ALGORITHMS` lists the 18 supported algorithms: HS256/384/512, RS256/384/512, PS256/384/512, ES256/384/512, ES256K, Ed25519, EdDSA and ML-DSA-44/65/87. `none` is never accepted.

When a key can use several algorithms, the choice follows a purpose (`sortJwsAlgorithms`, `negotiateJwsAlgorithm`, `Keyset`'s `purpose` option):

- `session` (short-lived keys, e.g. DPoP): ES256 first, ML-DSA after every other asymmetric algorithm;
- `long-term` (the `Keyset` default): ML-DSA first.

HMAC algorithms come last in both.

To sign a token carried in an HTTP header or a URL, pass `short: 'prefer'` or `short: 'require'` to the selection (`Keyset#createJwt`, `Keyset#findPrivateKey`, `sortJwsAlgorithms`): it ranks first, or keeps only, the algorithms whose signatures are at most 512 bytes long (all but ML-DSA). An alg-less Ed25519 key can sign as either `Ed25519` or `EdDSA` (RFC 9864).

## Errors

Every error is a `JoseError`, with a stable `code`, in one of two categories:

- `JwtVerifyError`: the token, or a key the peer controls, is invalid. Map it to the protocol's 4xx.
- `JoseInternalError` (`JwkError`, `JwtCreateError`): a fault in our own keys, configuration or platform. Let it propagate as a 500.

`JwkUnsupportedError` (a `JwkError`) means that the platform lacks the algorithm.
