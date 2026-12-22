---
'@atproto/lex-space': patch
---

`SpaceReader` and `SpaceClient` pass their DID resolver options (`didCache`, `onDidCacheError`, `plcDirectoryUrl`, …) on to the DID resolver they create, and to their default credential provider. `uri` is a getter.
