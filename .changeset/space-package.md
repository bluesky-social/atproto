---
'@atproto/space': minor
---

Library for atproto [permissioned spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data):

- Space repo commits (`RepoCommit`, `verifyCommit`). A commit has no signature: it commits to its records with an `LtHash` set hash, and HMACs keyed through a P-256 KEM (`encapsulate`, `decapsulate`) authenticate commits and records to a syncer.
- Reading, writing and verifying repo and space meta STAR archives (`writeRepoStar`, `verifyRepoStar`, `writeSpaceMetaStar`, `readSpaceMetaStar`).
- Delegation tokens, space credentials and client attestations (`createDelegationToken`, `createSpaceCredential`, `createClientAttestation`, `verifySpaceToken`).
- HTTP message signatures that bind a space credential to its audience (`createSpaceSigHeaders`, `verifyCredentialSig`).
