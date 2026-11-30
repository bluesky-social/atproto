---
'@atproto/lex': minor
'@atproto/lex-space': minor
---

Add `@atproto/lex-space`, to read and write [permissioned spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data) with `@atproto/lex`.

- `SpaceReader` reads a space with space credentials, obtained and renewed through a `DelegationTokenProvider` (and a `ClientAttestationProvider` for spaces restricted to specific apps). It reads the writer set (`writers()`), records (`records()`, `list()`, `listAll()`, `getRecord()`, `allRecords()`), repos (`getRepo()`, `listRepoOps()`, `syncRepo()`, `pullRepo()`) and blobs, verifying what it reads. Records are flagged `valid` when they match the space type's schema of their collection. On a server, give it an SSRF-protected `fetch`: the hosts it contacts are named by DID documents.
- `SpaceClient` extends it for an authenticated agent: `SpaceClient.openSpace()`, `SpaceClient.createSpace()`, typed writes of the space type's collections (`create()`, `put()`, `delete()`, `applyWrites()`), validated against its schemas, and lower level writes (`createRecord()`, …) of any collection.
- `SpaceManager` manages a space's lifecycle and policy, with a `SpacePolicyManager` for each baseline policy (`PersonalspacePolicyManager`, `MemberspacePolicyManager`, `ManagedspacePolicyManager`).
- `listSpaces()` lists the spaces the user holds a repo in or is the authority of.
