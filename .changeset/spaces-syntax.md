---
'@atproto/syntax': minor
---

Support AT URIs that address [permissioned space](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data) data: `at:space/{spaceDid}/{spaceType}/{skey}` for a space, followed by `/{authorDid}/{collection}/{rkey}` for a record within it.

- `parseAtUriString()`, `isAtUriString()` and the other AT URI validators accept space URIs, whose authority and author must be DIDs. `AtUriString` is now `PublicAtUriString | SpaceAtUriString`, and `AtUriParts` is now `PublicAtUriParts | SpaceAtUriParts`, discriminated by `isSpace`. The `AtUriStringBase` type is no longer exported.
- `ParseAtUriStringOptions` gains `type: 'public' | 'space'`, which rejects the other kind of URI and narrows the result type of `parseAtUriString()`, `isAtUriString()`, `ifAtUriString()`, `asAtUriString()` and `assertAtUriString()` accordingly.
- Add `isSpaceAtUriString()` (`SpaceAtUriString`), `isPublicAtUriString()`, `isSpaceRefString()` (`SpaceRefString`), the `SPACE_URI_PREFIX` constant, and the `SpaceRef` class: `SpaceRef.parse()` reads a space ref, `SpaceRef.for()` the space any space URI belongs to, and `recordUri(authorDid, collection, rkey)` builds the URI of a record in the space.
- `AtUri` gains `isSpace`, `authorDid`, `spaceDid`, `spaceType` and `skey`. Unlike a public URI, a space URI must be valid in full: `new AtUri()` throws on a handle or any other invalid part. On a space URI, `host` is the space DID, `origin` is `at:space/{spaceDid}`, and `collection` and `rkey` (and `unsafelySetCollection()` and `unsafelySetRkey()`) address the record part. `AtUri#did` is deprecated, as it is ambiguous on space URIs.
