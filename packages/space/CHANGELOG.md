# @atproto/space

## 0.1.3

### Patch Changes

- Updated dependencies [[`994e3a2`](https://github.com/bluesky-social/atproto/commit/994e3a26e833b577a173b72ab6a3ddac0c9a7ba0)]:
  - @atproto/lex-schema@0.4.3

## 0.1.2

### Patch Changes

- Updated dependencies [[`ed37ea1`](https://github.com/bluesky-social/atproto/commit/ed37ea1e060b93e110276ddb9673daca85c0c5f1)]:
  - @atproto/lex-data@0.1.13
  - @atproto/lex-cbor@0.1.13
  - @atproto/lex-schema@0.4.2
  - @atproto/star@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb)]:
  - @atproto/lex-data@0.1.12
  - @atproto/lex-cbor@0.1.12
  - @atproto/lex-schema@0.4.1
  - @atproto/star@0.1.1

## 0.1.0

### Minor Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Library for atproto [permissioned spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data):
  
  - Space repo commits (`RepoCommit`, `verifyCommit`). A commit has no signature: it commits to its records with an `LtHash` set hash, and HMACs keyed through a P-256 KEM (`encapsulate`, `decapsulate`) authenticate commits and records to a syncer.
  - Reading, writing and verifying repo and space meta STAR archives (`writeRepoStar`, `verifyRepoStar`, `writeSpaceMetaStar`, `readSpaceMetaStar`).
  - Delegation tokens, space credentials and client attestations (`createDelegationToken`, `createSpaceCredential`, `createClientAttestation`, `verifySpaceToken`).
  - HTTP message signatures that bind a space credential to its audience (`createSpaceSigHeaders`, `verifyCredentialSig`).

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/crypto@0.5.9
  - @atproto/lex-schema@0.4.0
  - @atproto/syntax@0.8.0
  - @atproto/star@0.1.0
