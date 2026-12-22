# @atproto/identity

TypeScript library for decentralized identities in [atproto](https://atproto.com) using DIDs and handles

[![NPM](https://img.shields.io/npm/v/@atproto/identity)](https://www.npmjs.com/package/@atproto/identity)
[![Github CI Status](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml/badge.svg)](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml)

## Example

Resolving a Handle and verifying against DID document:

```typescript
// Both resolvers own the SSRF-protected fetch they create, which `await using`
// closes once they go out of scope.
await using didres = new DidResolver({})
await using hdlres = new HandleResolver({})

const handle = 'atproto.com'
const did = await hdlres.resolve(handle)

if (did == undefined) {
  throw new Error('expected handle to resolve')
}
console.log(did) // did:plc:ewvi7nxzyoun6zhxrhs64oiz

const doc = await didres.resolve(did)
console.log(doc)

// additional resolutions of same DID will be cached for some time, unless forceRefresh flag is used
const doc2 = await didres.resolve(did, true)

// helper methods use the same cache
const data = await didres.resolveAtprotoData(did)

if (data.handle != handle) {
  throw new Error('invalid handle (did not match DID document)')
}
```

## SSRF protection

The resolvers use two fetch functions:

- `fetch`, for the hosts the operator trusts: the PLC directory (`did:plc`).
  It defaults to `globalThis.fetch`.
- `safeFetch`, for the hosts users choose: the handle
  `/.well-known/atproto-did` endpoint and `did:web` documents. It defaults to
  an SSRF-protected fetch built on `fetch`, which refuses private IPs,
  IP-literal hosts, `http:` URLs, custom ports, and a handful of forbidden
  domain names. A resolver that creates it closes it when disposed of
  (`Symbol.asyncDispose`).

A `safeFetch` is used as is and is never re-wrapped. An SSRF-protected fetch
must be passed as `safeFetch`: passed as `fetch`, it is wrapped by the default
`safeFetch`, and `did:web` and handle resolution fail. To resolve identities
against localhost or another private network (a test suite or a local dev
stack), opt out of the protection with the standard fetch:

```typescript
const idResolver = new IdResolver({ plcUrl, safeFetch: globalThis.fetch })
```

## License

This project is dual-licensed under MIT and Apache 2.0 terms:

- MIT license ([LICENSE-MIT.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-MIT.txt) or http://opensource.org/licenses/MIT)
- Apache License, Version 2.0, ([LICENSE-APACHE.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-APACHE.txt) or http://www.apache.org/licenses/LICENSE-2.0)

Downstream projects and end users may chose either license individually, or both together, at their discretion. The motivation for this dual-licensing is the additional software patent assurance provided by Apache 2.0.
