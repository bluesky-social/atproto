# @atproto/oauth-provider

Generic OAuth 2.0 and OpenID Connect authorization server for Node.js, with the
features [atproto](https://atproto.com/specs/oauth) requires (PAR, DPoP, PKCE,
`private_key_jwt` client authentication). The PDS and the entryway run it.

## Signing keys

The `keyset` signs access tokens. Build its keys with `importKey` (a JWK, PEM,
`KeyObject` or raw HMAC secret) or `generateKey`, both re-exported from
`@atproto/jwk-node`:

```ts
import { Keyset, importKey } from '@atproto/oauth-provider/provider'

const keyset = new Keyset([
  importKey(process.env.PRIVATE_KEY_1!, { kid: 'k1' }),
])
```

Access tokens travel in an `Authorization` header, so they are only ever signed
with a short algorithm (ES256 first; never ML-DSA). A keyset without a private
key for such an algorithm is refused when the provider is created.

## Header size limits

The provider accepts DPoP proofs signed with ML-DSA (advertised last, after the
classical algorithms). An ML-DSA proof is much larger than a classical one, and
travels in the `DPoP` header of every request:

| Algorithm | DPoP proof |
| --------- | ---------- |
| ES256     | ≈ 0.6 KB   |
| ML-DSA-44 | ≈ 6.0 KB   |
| ML-DSA-65 | ≈ 8.3 KB   |
| ML-DSA-87 | ≈ 11.2 KB  |

When self-hosting, make sure every proxy in front of the provider accepts them:

- nginx's default `large_client_header_buffers 4 8k` (8 KiB per header field)
  rejects ML-DSA-65 and ML-DSA-87 proofs over HTTP/1.1, and ML-DSA-87 proofs
  (≈ 8.9 KB once Huffman-coded) over HTTP/2 and HTTP/3 too.
- Node.js limits the request line and all headers together to 16 KiB
  (`http.maxHeaderSize`), which leaves about 5 KB beside an ML-DSA-87 proof for
  every other header, the access token included. A request object passed by
  value in the authorization URL (only when PAR is not required) shares that
  budget.
