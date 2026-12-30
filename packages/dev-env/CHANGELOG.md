# @atproto/dev-env

## 0.10.5

### Patch Changes

- Updated dependencies [[`4a84628`](https://github.com/bluesky-social/atproto/commit/4a84628d91b3ad5f00a398fd5b592c9f87545a86)]:
  - @atproto/api@0.35.1
  - @atproto/ozone@0.17.1
  - @atproto/bsky@0.7.2

## 0.10.4

### Patch Changes

- Updated dependencies [[`45b0677`](https://github.com/bluesky-social/atproto/commit/45b0677f574d144b4b3f35668c5d730343791576), [`a533e38`](https://github.com/bluesky-social/atproto/commit/a533e382d8972d0c201b83738093aba815dbf714), [`ffb1c16`](https://github.com/bluesky-social/atproto/commit/ffb1c16a9db8ce50130efab334747d501015afb2), [`6f48ed9`](https://github.com/bluesky-social/atproto/commit/6f48ed9d0b3d8d72f2bf6f370477f515b686e3a3), [`3fb4b98`](https://github.com/bluesky-social/atproto/commit/3fb4b98ddbe6fbc20a445b4fcd15eaf74883dc5a), [`b1d1880`](https://github.com/bluesky-social/atproto/commit/b1d1880b0c8803bc02a11e3cbf0e8c9dfe625c59)]:
  - @atproto/bsky@0.7.1
  - @atproto/ozone@0.17.0
  - @atproto/api@0.35.0

## 0.10.3

### Patch Changes

- [#6201](https://github.com/bluesky-social/atproto/pull/6201) [`c359beb`](https://github.com/bluesky-social/atproto/commit/c359beb45a1565b88ccae524c5ba6215e45d2bff) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Store the labels of every labeler the local dataplane indexed, from each one's `com.atproto.label.subscribeLabels`, so that Ozone's labels reach the AppView in dev-env.

- [#6196](https://github.com/bluesky-social/atproto/pull/6196) [`672f724`](https://github.com/bluesky-social/atproto/commit/672f7247b3036bd4021b11c9df727da0c4deb57c) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Apply Ozone's takedowns in dev-env by polling its moderation events from the local dataplane, instead of having Ozone push them to the AppView.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Pass a `safeFetch` to the identity resolvers, and dispose of the identity resolvers and fetch functions on shutdown.
- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`869ab2f`](https://github.com/bluesky-social/atproto/commit/869ab2fb954abd7a5b37b87c70820e5525a7a0fa), [`fbde36c`](https://github.com/bluesky-social/atproto/commit/fbde36c25edcb2782883e1a65467ea839c016e4a), [`c359beb`](https://github.com/bluesky-social/atproto/commit/c359beb45a1565b88ccae524c5ba6215e45d2bff), [`1669793`](https://github.com/bluesky-social/atproto/commit/1669793f9304c79f8293355155608eee1c46a1d4), [`88817b0`](https://github.com/bluesky-social/atproto/commit/88817b046bc391c7b768995bcde7758781618bbd), [`f0785b2`](https://github.com/bluesky-social/atproto/commit/f0785b2620704a3beaf272a3abbafa025052e515), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`3cacbcf`](https://github.com/bluesky-social/atproto/commit/3cacbcf2f13de246d727586d9dd5f89976b14e0c), [`672f724`](https://github.com/bluesky-social/atproto/commit/672f7247b3036bd4021b11c9df727da0c4deb57c), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`54aa03b`](https://github.com/bluesky-social/atproto/commit/54aa03b87e7088f42034266299f020222db7b35e), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`994e3a2`](https://github.com/bluesky-social/atproto/commit/994e3a26e833b577a173b72ab6a3ddac0c9a7ba0), [`526117a`](https://github.com/bluesky-social/atproto/commit/526117af0fba049bf19b2fc397212fa96bde4859), [`1548314`](https://github.com/bluesky-social/atproto/commit/15483147432793c93253c58397813f75c6d41a08)]:
  - @atproto/bsky@0.7.0
  - @atproto/api@0.34.3
  - @atproto/ozone@0.16.19
  - @atproto/pds@0.7.3
  - @atproto/identity@0.6.0
  - @atproto/lex-schema@0.4.3
  - @atproto/xrpc-server@0.13.25
  - @atproto/lex-client@0.7.6
  - @atproto/sync@0.4.40

## 0.10.2

### Patch Changes

- Updated dependencies [[`ce2a258`](https://github.com/bluesky-social/atproto/commit/ce2a258e0690e3c1d63887c54d2707e6113c4220)]:
  - @atproto/bsky@0.6.2

## 0.10.1

### Patch Changes

- Updated dependencies [[`720f365`](https://github.com/bluesky-social/atproto/commit/720f365c1872319a0f77ad1b263cb25d9d95d24e)]:
  - @atproto/bsky@0.6.1

## 0.10.0

### Minor Changes

- [#6186](https://github.com/bluesky-social/atproto/pull/6186) [`863373a`](https://github.com/bluesky-social/atproto/commit/863373a408389c45911ad5574b54a4f73877fed0) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Remove the admin password (`role`) auth and `BSKY_ADMIN_PASSWORDS`. `app.bsky.contact.sendNotification` accepts only internal service tokens, `com.atproto.admin.getSubjectStatus` and `com.atproto.admin.updateSubjectStatus` only the mod service.

### Patch Changes

- [#6173](https://github.com/bluesky-social/atproto/pull/6173) [`adc9366`](https://github.com/bluesky-social/atproto/commit/adc93663cabec350378e527c31554971ef970472) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **A PDS with an S3 blob store now needs `s3:ListBucket` on its bucket**, to list a deleted account's objects. Without it, account deletions still succeed, but the PDS removes none of their data, and a deleted DID can't be created on it again, until the permission is granted. Each attempt logs an error that names the permission.
  
  Make account deletion durable. Deleting an account hides its actor store with an atomic rename, sequences its tombstone, then deletes its rows, each step idempotent so that a failed deletion is finished by retrying it. A sweep then removes the hidden store and the account's blobs, retrying until it succeeds, and a DID can't be re-created while its store is hidden. `com.atproto.admin.deleteAccount` no longer sequences a tombstone for a DID with nothing to delete, and deletes a store without an account only once it has gone unchanged for 10 minutes, since a more recent one may belong to an account being created. Opening a SQLite database no longer creates it unless the caller passes `create: true`, as first boot and actor store creation do. Opening an actor store that has no schema fails with `Actor store is unreadable`, logs its DID and counts it in `actor_store.unreadable`: its account must be deleted, or its store restored. `BlobStore` implementations must now provide `deleteAll()`, which deletes every blob of an account without needing their CIDs; `S3BlobStore` implements it by listing the account's objects.
- Updated dependencies [[`941254a`](https://github.com/bluesky-social/atproto/commit/941254a16eff3521541b00235d0fce711bdf7b22), [`941254a`](https://github.com/bluesky-social/atproto/commit/941254a16eff3521541b00235d0fce711bdf7b22), [`863373a`](https://github.com/bluesky-social/atproto/commit/863373a408389c45911ad5574b54a4f73877fed0), [`adc9366`](https://github.com/bluesky-social/atproto/commit/adc93663cabec350378e527c31554971ef970472), [`a0c2f47`](https://github.com/bluesky-social/atproto/commit/a0c2f47a56d4fb335e5f93a60a6cab85a19a0b7d), [`4284aa0`](https://github.com/bluesky-social/atproto/commit/4284aa0e86df4ee8fbfb7b9cdf5f075c02507cc5), [`72da22f`](https://github.com/bluesky-social/atproto/commit/72da22f9e77baa28bd1aa64f7b343940ca72d44c)]:
  - @atproto/bsky@0.6.0
  - @atproto/pds@0.7.2
  - @atproto/ozone@0.16.18
  - @atproto/sync@0.4.39
  - @atproto/common-web@0.5.23
  - @atproto/lex-client@0.7.5
  - @atproto/lex-schema@0.4.2
  - @atproto/lexicon@0.7.25
  - @atproto/xrpc-server@0.13.24
  - @atproto/bsync@0.1.19
  - @atproto/api@0.34.2
  - @atproto/identity@0.5.32

## 0.9.1

### Patch Changes

- Updated dependencies [[`7a60b77`](https://github.com/bluesky-social/atproto/commit/7a60b775809eac05168c0fcce8fcf6b449a7fed0)]:
  - @atproto/bsky@0.5.39
  - @atproto/api@0.34.1

## 0.9.0

### Minor Changes

- [#6161](https://github.com/bluesky-social/atproto/pull/6161) [`545fb4d`](https://github.com/bluesky-social/atproto/commit/545fb4dc55b768e511e34c75ab9521834f594e2b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Services listen on a port the OS picks, or take over a socket bound before they are configured (`ReservedPort`), rather than on port numbers picked ahead of time, which another process could bind first. `TestBsky` indexes a PDS's repos once `subscribeRepos()` is called, rather than subscribing to `repoProvider` from its config, and `BskyConfig` drops `repoProvider` and `pdsPort`.

### Patch Changes

- [#6170](https://github.com/bluesky-social/atproto/pull/6170) [`c2aca27`](https://github.com/bluesky-social/atproto/commit/c2aca2787893b229d1df1f07a72b86a7de36a85f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `TestNetwork` creates the DIDs of the ozone and lexicon-authority accounts on the PLC, rather than on a third-party PDS that it started to host them until they migrated to its PDS. The PDSes of `TestNetworkNoAppView` are configured with the lexicon authority's DID from the start.
- Updated dependencies [[`280ff3a`](https://github.com/bluesky-social/atproto/commit/280ff3af851e2f30d1f7f1b919177c45685d88d0), [`7cbe6ac`](https://github.com/bluesky-social/atproto/commit/7cbe6acff087b9ab5b142e27fbc87e5369b0658f), [`0679eda`](https://github.com/bluesky-social/atproto/commit/0679eda616f01f7a6d094d4944abf5a063aace98), [`545fb4d`](https://github.com/bluesky-social/atproto/commit/545fb4dc55b768e511e34c75ab9521834f594e2b), [`6cac99b`](https://github.com/bluesky-social/atproto/commit/6cac99b3028ae08a73b13b11400405d24a631c89), [`0d3ed47`](https://github.com/bluesky-social/atproto/commit/0d3ed47675ec1cb02cc21f616656b2f9b61dd323), [`14ffd74`](https://github.com/bluesky-social/atproto/commit/14ffd74515ba171a98bdd0323c41ff6fff99ba18), [`ce1adfc`](https://github.com/bluesky-social/atproto/commit/ce1adfc4e43a80831366cbd5ff82d6fab963ab26), [`0679eda`](https://github.com/bluesky-social/atproto/commit/0679eda616f01f7a6d094d4944abf5a063aace98)]:
  - @atproto/bsky@0.5.38
  - @atproto/ozone@0.16.17
  - @atproto/pds@0.7.1

## 0.8.8

### Patch Changes

- Updated dependencies [[`d2f3fc5`](https://github.com/bluesky-social/atproto/commit/d2f3fc5dedd148e745a1d23399fa70c3a55e113e)]:
  - @atproto/bsky@0.5.37
  - @atproto/ozone@0.16.16

## 0.8.7

### Patch Changes

- Updated dependencies [[`64132a9`](https://github.com/bluesky-social/atproto/commit/64132a95672b30a0c13dc796b9b0d9ee82cec332), [`f536754`](https://github.com/bluesky-social/atproto/commit/f536754c15a4c04c642bb6bfd9a9060e5a71172f), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`7a9111b`](https://github.com/bluesky-social/atproto/commit/7a9111b3e6a5a83d81ac28f982425c1925bcd66e), [`ba4721b`](https://github.com/bluesky-social/atproto/commit/ba4721bc410c3c3c9aba906497a3b24ba4f135d6), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`7efcd99`](https://github.com/bluesky-social/atproto/commit/7efcd999fe8fa2df447cc771b63c48c03a5e017d), [`be6ddda`](https://github.com/bluesky-social/atproto/commit/be6ddda6ef9d0ce340831f86aca239f27271a7d7), [`f536754`](https://github.com/bluesky-social/atproto/commit/f536754c15a4c04c642bb6bfd9a9060e5a71172f), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`7081935`](https://github.com/bluesky-social/atproto/commit/7081935c79ded94a1c38b3e53a497f0ad6532fc6), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`f536754`](https://github.com/bluesky-social/atproto/commit/f536754c15a4c04c642bb6bfd9a9060e5a71172f), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6), [`1c9bd44`](https://github.com/bluesky-social/atproto/commit/1c9bd44c0f7ac3857d9fc1cc1d852c6d872b7f53), [`0b9de5b`](https://github.com/bluesky-social/atproto/commit/0b9de5b322b2c6394542bd4dd77e516bccb6a516), [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto/bsky@0.5.36
  - @atproto/xrpc-server@0.13.23
  - @atproto/pds@0.7.0
  - @atproto/api@0.34.0
  - @atproto/ozone@0.16.15
  - @atproto/identity@0.5.31
  - @atproto/sync@0.4.38
  - @atproto/lex-client@0.7.4

## 0.8.6

### Patch Changes

- Updated dependencies [[`ead65f3`](https://github.com/bluesky-social/atproto/commit/ead65f37e90d7128829e94685ed37bce7db397bb), [`ead65f3`](https://github.com/bluesky-social/atproto/commit/ead65f37e90d7128829e94685ed37bce7db397bb)]:
  - @atproto/api@0.33.3
  - @atproto/bsky@0.5.35

## 0.8.5

### Patch Changes

- Updated dependencies [[`3d435e7`](https://github.com/bluesky-social/atproto/commit/3d435e7676749d86a487299756a8a8805adb2203), [`2d32cd6`](https://github.com/bluesky-social/atproto/commit/2d32cd65dd8154c1b051c3f3f9fb4ca0752e7a82)]:
  - @atproto/bsky@0.5.34
  - @atproto/pds@0.6.6

## 0.8.4

### Patch Changes

- Updated dependencies [[`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`fde33b6`](https://github.com/bluesky-social/atproto/commit/fde33b678779a8baa234ae8c4da7f304dbb8a2f9), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb), [`fe62df1`](https://github.com/bluesky-social/atproto/commit/fe62df1a3303946e2f7a619bb324ed5ee2d90293), [`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb)]:
  - @atproto/bsky@0.5.33
  - @atproto/pds@0.6.5
  - @atproto/common-web@0.5.22
  - @atproto/lexicon@0.7.24
  - @atproto/xrpc-server@0.13.22
  - @atproto/lex-client@0.7.3
  - @atproto/lex-schema@0.4.1
  - @atproto/ozone@0.16.14
  - @atproto/sync@0.4.37
  - @atproto/api@0.33.2
  - @atproto/identity@0.5.30
  - @atproto/bsync@0.1.18

## 0.8.3

### Patch Changes

- Updated dependencies [[`0fee8d1`](https://github.com/bluesky-social/atproto/commit/0fee8d1d23a0138bd2759fcd1c2e2a10c94fffc9)]:
  - @atproto/bsky@0.5.32

## 0.8.2

### Patch Changes

- Updated dependencies [[`19d7b74`](https://github.com/bluesky-social/atproto/commit/19d7b74449312a13c3be5aeeeba7f99c025eca10), [`98095d8`](https://github.com/bluesky-social/atproto/commit/98095d8e5ab412e33a55ca3368eab09220ba0908)]:
  - @atproto/bsky@0.5.31
  - @atproto/api@0.33.1
  - @atproto/ozone@0.16.13
  - @atproto/pds@0.6.4

## 0.8.1

### Patch Changes

- Updated dependencies [[`ec80247`](https://github.com/bluesky-social/atproto/commit/ec80247136edf0cd2c7fda8ebdcb25c4c635926a)]:
  - @atproto/bsky@0.5.30

## 0.8.0

### Minor Changes

- [#6112](https://github.com/bluesky-social/atproto/pull/6112) [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Require Node 24, whose `AsyncDisposableStack` replaces the `core-js` polyfill

### Patch Changes

- [#6112](https://github.com/bluesky-social/atproto/pull/6112) [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `@atproto/dev-env/fixtures`, vitest fixture functions for test networks and seeds, and `TestNetwork.migrate()` to set up the template database they copy. Also add `assetPath()`, `postsSeed` and `IntrospectServer[Symbol.asyncDispose]`. `SeedClient.uploadFile()` now uses the file name as the image alt text, and the `start` and `dev` scripts no longer start postgres and redis themselves.
- Updated dependencies [[`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`b5dcee4`](https://github.com/bluesky-social/atproto/commit/b5dcee4525770752e54575e66d2f6ed4826d5594), [`f291807`](https://github.com/bluesky-social/atproto/commit/f29180750006caec2b62cbf6a024fe54442681e9), [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`d0dc7d3`](https://github.com/bluesky-social/atproto/commit/d0dc7d3174d9443836b820c2c25f6e7af9a8cb3e), [`b7fb8f6`](https://github.com/bluesky-social/atproto/commit/b7fb8f626b3c67911a330842a772aafb42c2dce5), [`78bc698`](https://github.com/bluesky-social/atproto/commit/78bc698d7a7048e7989336ca977ecd8257332071)]:
  - @atproto/bsky@0.5.29
  - @atproto/bsync@0.1.17
  - @atproto/ozone@0.16.12
  - @atproto/xrpc-server@0.13.21
  - @atproto/pds@0.6.3
  - @atproto/sync@0.4.36

## 0.7.30

### Patch Changes

- Updated dependencies [[`b8aa453`](https://github.com/bluesky-social/atproto/commit/b8aa453fe0ee7dfd93dbdc6ce62fa9224ed3983e), [`f608233`](https://github.com/bluesky-social/atproto/commit/f6082330b0464dd6d30a0addd279396dc58de6ae), [`a058087`](https://github.com/bluesky-social/atproto/commit/a0580878772aff01cc24b7ec907f0b221db5ac1c), [`bc47cf3`](https://github.com/bluesky-social/atproto/commit/bc47cf352627508423ce25528ce5ad646d7ebb80), [`675396f`](https://github.com/bluesky-social/atproto/commit/675396f349891c9a153a0046d35c86ec7032bc82), [`024939f`](https://github.com/bluesky-social/atproto/commit/024939fb69eefab328686f61bdd275f31c8583aa), [`a058087`](https://github.com/bluesky-social/atproto/commit/a0580878772aff01cc24b7ec907f0b221db5ac1c), [`494f852`](https://github.com/bluesky-social/atproto/commit/494f8525ea3de891ee9274aa707a31a048e8fdc4), [`f80d3e3`](https://github.com/bluesky-social/atproto/commit/f80d3e37d6b1ece0e3229687d821dc114470fb1c), [`62331a5`](https://github.com/bluesky-social/atproto/commit/62331a5da19d7f89334540e7196e4a6f84c6ca83), [`bd67b90`](https://github.com/bluesky-social/atproto/commit/bd67b90374a5f5b3b07bd3e9d011214d1547bb99), [`3e80e2d`](https://github.com/bluesky-social/atproto/commit/3e80e2d7be98aab4239b5c54cd0f05b33975b9d0)]:
  - @atproto/bsky@0.5.28
  - @atproto/api@0.33.0
  - @atproto/identity@0.5.29
  - @atproto/ozone@0.16.11
  - @atproto/pds@0.6.2
  - @atproto/sync@0.4.35

## 0.7.29

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.6.1

## 0.7.28

### Patch Changes

- Updated dependencies [[`1537f6b`](https://github.com/bluesky-social/atproto/commit/1537f6b529a86a6596eb6bacd646fdb971277e6f)]:
  - @atproto/bsky@0.5.27

## 0.7.27

### Patch Changes

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `TestNetworkNoAppView` accepts `extraPdses`, to start more PDSes on its PLC, each with its own handle domain (`.test2`, `.test3`, …). `mockNetworkUtilities()` and `mockResolvers()` accept several PDSes, and the introspection server lists every PDS under `pdses`.

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `TestNetworkNoAppView` accepts `lexiconAuthority`, to create a lexicon authority account that every PDS resolves lexicons from, as `TestNetwork` always does. The lexicon authority now also publishes a `com.example.group` space declaration.

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `TestPlc` serves DID documents with `Multikey` verification methods, as plc.directory does.

- [#6031](https://github.com/bluesky-social/atproto/pull/6031) [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add a `start:multi-pds` script that runs several PDSes (three by default) sharing a PLC and a lexicon authority, with seeded accounts. Its introspection server lists every PDS and the lexicon authority's credentials.
- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`90d55a9`](https://github.com/bluesky-social/atproto/commit/90d55a98535f0d2cb3b60000c5cccda384dac641), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/crypto@0.5.9
  - @atproto/sync@0.4.34
  - @atproto/lex-schema@0.4.0
  - @atproto/lexicon@0.7.23
  - @atproto/common-web@0.5.21
  - @atproto/pds@0.6.0
  - @atproto/api@0.32.11
  - @atproto/syntax@0.8.0
  - @atproto/bsky@0.5.26
  - @atproto/identity@0.5.28
  - @atproto/ozone@0.16.10
  - @atproto/xrpc-server@0.13.20
  - @atproto/lex-client@0.7.2
  - @atproto/bsync@0.1.16

## 0.7.26

### Patch Changes

- [#6069](https://github.com/bluesky-social/atproto/pull/6069) [`a12c018`](https://github.com/bluesky-social/atproto/commit/a12c0183334eb7e0ea4d2f297a6202f1ef7fea0a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Close the services already started when creating a test network, PDS, AppView, bsync or Ozone instance fails partway through. `TestPlc` and `TestBsync` now implement `Symbol.asyncDispose`, like the other fixtures, and the fixture constructors take an optional `AsyncDisposable` that `close()` releases (by default, one releasing the services they are given).

- [#6066](https://github.com/bluesky-social/atproto/pull/6066) [`cfe729b`](https://github.com/bluesky-social/atproto/commit/cfe729bd978c5b182e9b67c34bdd8b69be7225f7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add a `backgroundConcurrency` option to `RepoSubscription`, which dev-env sets to 1 so the AppView's count recounts run one at a time, working around a lost update in bsky's indexer that made snapshot tests flaky

- [#6067](https://github.com/bluesky-social/atproto/pull/6067) [`eb87094`](https://github.com/bluesky-social/atproto/commit/eb87094ab21a8312b45d14b5dacfdaab05a1fb79) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make `uniqueLockId` throw a `RangeError` once its 1000 lock ids are used, instead of looping forever.
- Updated dependencies [[`3b56112`](https://github.com/bluesky-social/atproto/commit/3b56112c75f97e9c188acb3c5ccdc3fe8c6a4fc8), [`cfe729b`](https://github.com/bluesky-social/atproto/commit/cfe729bd978c5b182e9b67c34bdd8b69be7225f7), [`17fa277`](https://github.com/bluesky-social/atproto/commit/17fa277a6ebf51b1b2e135bb6fe214713b5d143e), [`319f12c`](https://github.com/bluesky-social/atproto/commit/319f12cd01d114316503e6ac3cfcb36706c4704e), [`4f13ffc`](https://github.com/bluesky-social/atproto/commit/4f13ffcb8b7ef4a8c3b2440ce0270f1068e33840), [`f57c45d`](https://github.com/bluesky-social/atproto/commit/f57c45d34dc01196cbe70d2dedfe7e005c2337cd)]:
  - @atproto/api@0.32.10
  - @atproto/bsky@0.5.25
  - @atproto/ozone@0.16.9
  - @atproto/bsync@0.1.15
  - @atproto/pds@0.5.70
  - @atproto/sync@0.4.33
  - @atproto/xrpc-server@0.13.19

## 0.7.25

### Patch Changes

- Updated dependencies [[`32e537e`](https://github.com/bluesky-social/atproto/commit/32e537ed8d6d1b1392c69638affc892209b9d492), [`32e537e`](https://github.com/bluesky-social/atproto/commit/32e537ed8d6d1b1392c69638affc892209b9d492)]:
  - @atproto/pds@0.5.69
  - @atproto/api@0.32.9
  - @atproto/bsky@0.5.24

## 0.7.24

### Patch Changes

- Updated dependencies [[`d7799ea`](https://github.com/bluesky-social/atproto/commit/d7799ead850aeed35aa38874854d086efdcb2695), [`6d6ec75`](https://github.com/bluesky-social/atproto/commit/6d6ec75578ec1512ca677e63c76db4fe753ec1e7), [`f6d3902`](https://github.com/bluesky-social/atproto/commit/f6d3902d523f2e35a8b47a57a055936b946ce8e9), [`32e4abf`](https://github.com/bluesky-social/atproto/commit/32e4abfe030783b1289a1e9d628d163b826418b2)]:
  - @atproto/bsky@0.5.23
  - @atproto/ozone@0.16.8
  - @atproto/api@0.32.8
  - @atproto/pds@0.5.68
  - @atproto/bsync@0.1.14

## 0.7.23

### Patch Changes

- Updated dependencies [[`62410de`](https://github.com/bluesky-social/atproto/commit/62410de90098039dbf71ef544b2bc5194f11e84a), [`6a61eaf`](https://github.com/bluesky-social/atproto/commit/6a61eafd85b32fcefa37f327b2a51b7f923692ac)]:
  - @atproto/pds@0.5.67
  - @atproto/sync@0.4.32
  - @atproto/lex-client@0.7.1
  - @atproto/bsky@0.5.22
  - @atproto/ozone@0.16.7
  - @atproto/xrpc-server@0.13.18

## 0.7.22

### Patch Changes

- Updated dependencies [[`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff), [`315aba7`](https://github.com/bluesky-social/atproto/commit/315aba7d157f2e7376b56e927e9bc088a3a622c1), [`2ed73cc`](https://github.com/bluesky-social/atproto/commit/2ed73cc657769447d2617f1c3642b06f69b69dc5)]:
  - @atproto/lex-client@0.7.0
  - @atproto/lex-schema@0.3.2
  - @atproto/bsky@0.5.21
  - @atproto/identity@0.5.27
  - @atproto/ozone@0.16.6
  - @atproto/pds@0.5.66
  - @atproto/xrpc-server@0.13.17
  - @atproto/sync@0.4.31

## 0.7.21

### Patch Changes

- Updated dependencies [[`ea36fae`](https://github.com/bluesky-social/atproto/commit/ea36fae222c5352629cd0b73808825550623668b), [`ea36fae`](https://github.com/bluesky-social/atproto/commit/ea36fae222c5352629cd0b73808825550623668b)]:
  - @atproto/bsky@0.5.20
  - @atproto/api@0.32.7
  - @atproto/ozone@0.16.5

## 0.7.20

### Patch Changes

- Updated dependencies [[`1ec588b`](https://github.com/bluesky-social/atproto/commit/1ec588b282a9a04454994ecfac53d66495c13960), [`4bcb150`](https://github.com/bluesky-social/atproto/commit/4bcb1507a9b399ac843c11a4c72bf4a3c41e899c), [`5b61edd`](https://github.com/bluesky-social/atproto/commit/5b61edd5a4611fc5669569a492bf69208f70d686), [`67fc7db`](https://github.com/bluesky-social/atproto/commit/67fc7db6e644fe32880335c404195b31d3840acf), [`906202d`](https://github.com/bluesky-social/atproto/commit/906202dc65cb9c0ea9a1f46558e98026a058e6a1), [`5b61edd`](https://github.com/bluesky-social/atproto/commit/5b61edd5a4611fc5669569a492bf69208f70d686)]:
  - @atproto/pds@0.5.65
  - @atproto/bsky@0.5.19
  - @atproto/bsync@0.1.13
  - @atproto/ozone@0.16.4
  - @atproto/common-web@0.5.20
  - @atproto/lex-client@0.6.2
  - @atproto/xrpc-server@0.13.16
  - @atproto/api@0.32.6
  - @atproto/identity@0.5.26
  - @atproto/lexicon@0.7.22
  - @atproto/sync@0.4.30

## 0.7.19

### Patch Changes

- Updated dependencies [[`58e882b`](https://github.com/bluesky-social/atproto/commit/58e882b7b0bbe6bb186fd0652be87dd88ba1e935), [`38aa4f4`](https://github.com/bluesky-social/atproto/commit/38aa4f4ddb7e3e2e726e152c66569d90c4e74304)]:
  - @atproto/ozone@0.16.3
  - @atproto/bsky@0.5.18

## 0.7.18

### Patch Changes

- Updated dependencies [[`1079900`](https://github.com/bluesky-social/atproto/commit/1079900b5ba5e8b31ef01d3efcd22a556a611a8a), [`1079900`](https://github.com/bluesky-social/atproto/commit/1079900b5ba5e8b31ef01d3efcd22a556a611a8a), [`2c3b0a2`](https://github.com/bluesky-social/atproto/commit/2c3b0a20905a8269437ba8f7ba48e15c1ba9527e), [`b6408e5`](https://github.com/bluesky-social/atproto/commit/b6408e54bc62eb7d5d32c4d401865af6aec0085c)]:
  - @atproto/api@0.32.5
  - @atproto/bsky@0.5.17
  - @atproto/ozone@0.16.2
  - @atproto/pds@0.5.64

## 0.7.17

### Patch Changes

- Updated dependencies [[`ee63e5e`](https://github.com/bluesky-social/atproto/commit/ee63e5ede255e40251a9e761befec9d623dfb1ec), [`ee63e5e`](https://github.com/bluesky-social/atproto/commit/ee63e5ede255e40251a9e761befec9d623dfb1ec), [`2a3aa1d`](https://github.com/bluesky-social/atproto/commit/2a3aa1d1ae4b56c7a6db12d442e525ce951ba763), [`d9cdc54`](https://github.com/bluesky-social/atproto/commit/d9cdc5400d893880203bd625e0748434d99fd02b), [`2a3aa1d`](https://github.com/bluesky-social/atproto/commit/2a3aa1d1ae4b56c7a6db12d442e525ce951ba763), [`d9cdc54`](https://github.com/bluesky-social/atproto/commit/d9cdc5400d893880203bd625e0748434d99fd02b), [`33d620b`](https://github.com/bluesky-social/atproto/commit/33d620b2ffc4b9a5b4959cbcc1262c5138c8a506), [`1403383`](https://github.com/bluesky-social/atproto/commit/1403383ea89737ff1910346107a4ef822e4ef6d5)]:
  - @atproto/syntax@0.7.9
  - @atproto/lex-schema@0.3.1
  - @atproto/bsky@0.5.16
  - @atproto/api@0.32.4
  - @atproto/ozone@0.16.1
  - @atproto/bsync@0.1.12
  - @atproto/common-web@0.5.19
  - @atproto/lexicon@0.7.21
  - @atproto/pds@0.5.63
  - @atproto/sync@0.4.29
  - @atproto/lex-client@0.6.1
  - @atproto/xrpc-server@0.13.15
  - @atproto/identity@0.5.25

## 0.7.16

### Patch Changes

- Updated dependencies [[`57ac20d`](https://github.com/bluesky-social/atproto/commit/57ac20d8f387707e66fc88cdf57ff88b76678331), [`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7), [`c310166`](https://github.com/bluesky-social/atproto/commit/c310166de0faf14674a22f0717f8f1260e2b64ff), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`6ee0f4d`](https://github.com/bluesky-social/atproto/commit/6ee0f4d7971dcc71efaab785aff4d4ef341a1c32), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4), [`f1155c4`](https://github.com/bluesky-social/atproto/commit/f1155c41163947e583036a041ea6195b7efd0247), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`6ebb491`](https://github.com/bluesky-social/atproto/commit/6ebb491acbc5158b64ff9e3dbb14aed0de5cd3f1), [`02f162e`](https://github.com/bluesky-social/atproto/commit/02f162ecd551b90dd34220cf3d35b199c714395f), [`bb765e9`](https://github.com/bluesky-social/atproto/commit/bb765e9bd2330900088755f29a6fb530138e39c4), [`b6adb51`](https://github.com/bluesky-social/atproto/commit/b6adb51325ae1822f081ea447174671b2744e074), [`627b309`](https://github.com/bluesky-social/atproto/commit/627b30915833582c2dc8f8e32cac85d3516ffc20), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`8a0e077`](https://github.com/bluesky-social/atproto/commit/8a0e077d4667a59df2aa10dfde0f9c4bc1a9fd1b)]:
  - @atproto/ozone@0.16.0
  - @atproto/api@0.32.3
  - @atproto/bsky@0.5.15
  - @atproto/lex-client@0.6.0
  - @atproto/lex-schema@0.3.0
  - @atproto/syntax@0.7.8
  - @atproto/bsync@0.1.11
  - @atproto/crypto@0.5.8
  - @atproto/pds@0.5.62
  - @atproto/xrpc-server@0.13.14
  - @atproto/sync@0.4.28
  - @atproto/identity@0.5.24
  - @atproto/common-web@0.5.18
  - @atproto/lexicon@0.7.20

## 0.7.15

### Patch Changes

- Updated dependencies [[`bc2ac56`](https://github.com/bluesky-social/atproto/commit/bc2ac561f723e0d85cafcfd2cf80747f00ec4093), [`d3adef8`](https://github.com/bluesky-social/atproto/commit/d3adef81c0162a71679879391075520ed866ab1f), [`b54391d`](https://github.com/bluesky-social/atproto/commit/b54391d5d6217389daf7f3a52ba645c9f67d62ac)]:
  - @atproto/ozone@0.15.3
  - @atproto/bsky@0.5.14

## 0.7.14

### Patch Changes

- Updated dependencies [[`8ed6d3d`](https://github.com/bluesky-social/atproto/commit/8ed6d3d48b0a02a665a5931866d1259cc31c5bfd), [`8d84a6c`](https://github.com/bluesky-social/atproto/commit/8d84a6cea64c5d0aa064f291b09c3eea2eb61b65), [`3f7eb87`](https://github.com/bluesky-social/atproto/commit/3f7eb87d02831bffc2f8a67907ce739aeaa300f0), [`e1c4481`](https://github.com/bluesky-social/atproto/commit/e1c448148c7ecf21aff45edc8c922630049b9b14), [`b575ca1`](https://github.com/bluesky-social/atproto/commit/b575ca131e66ae2f71efcd9d1cabe03e392c218f), [`137591c`](https://github.com/bluesky-social/atproto/commit/137591c05548c263fad91062376ecdb320c11ff3), [`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b), [`7efa83f`](https://github.com/bluesky-social/atproto/commit/7efa83ff50c31069b730443978e8a7edc4f1da62), [`ce21dda`](https://github.com/bluesky-social/atproto/commit/ce21dda25d4ab002bccbcb7b0ea16629ea2ea88b), [`b5dfe0b`](https://github.com/bluesky-social/atproto/commit/b5dfe0b80ac4f14f56b3c9b797e0e50d2e194a3b)]:
  - @atproto/bsync@0.1.10
  - @atproto/pds@0.5.61
  - @atproto/bsky@0.5.13
  - @atproto/api@0.32.2
  - @atproto/ozone@0.15.2
  - @atproto/lex-client@0.5.0
  - @atproto/xrpc-server@0.13.13
  - @atproto/sync@0.4.27

## 0.7.13

### Patch Changes

- [#4722](https://github.com/bluesky-social/atproto/pull/4722) [`b9f1f1d`](https://github.com/bluesky-social/atproto/commit/b9f1f1d2b169cc509e192350496049cf93d6115d) Thanks [@gcwill70](https://github.com/gcwill70)! - Add bounded bulk moderation actions with per-subject report targeting, external IDs, and partial-failure results.
- Updated dependencies [[`9f605e0`](https://github.com/bluesky-social/atproto/commit/9f605e0fb117173dea8b5c1e9d6ad13bd6995c7f), [`56201be`](https://github.com/bluesky-social/atproto/commit/56201be4acdcb4333f2da430ce62f6e9a42aa79d), [`7dd086d`](https://github.com/bluesky-social/atproto/commit/7dd086d4de20d22777a64043ee29f4afa9a5811b), [`d330b0c`](https://github.com/bluesky-social/atproto/commit/d330b0ca6ff6ecdaaef4ef6ab56caf750d0c4b74), [`1e5118f`](https://github.com/bluesky-social/atproto/commit/1e5118f626ed91f65df248b7c2c9bb1bf37a9407), [`b9f1f1d`](https://github.com/bluesky-social/atproto/commit/b9f1f1d2b169cc509e192350496049cf93d6115d), [`918a000`](https://github.com/bluesky-social/atproto/commit/918a0002850b65e370f32779e17682531fda9c29), [`50877cc`](https://github.com/bluesky-social/atproto/commit/50877ccd37254ad8170c6cdcdd38014b377203d5)]:
  - @atproto/bsky@0.5.12
  - @atproto/pds@0.5.60
  - @atproto/ozone@0.15.1
  - @atproto/api@0.32.1

## 0.7.12

### Patch Changes

- Updated dependencies [[`156b4a4`](https://github.com/bluesky-social/atproto/commit/156b4a4ed722d02f0f30f8ab9a00aa366c74782c)]:
  - @atproto/bsky@0.5.11

## 0.7.11

### Patch Changes

- Updated dependencies [[`f174012`](https://github.com/bluesky-social/atproto/commit/f174012f740357c0dfa6c2525a9d69562dbd7f38)]:
  - @atproto/ozone@0.15.0
  - @atproto/api@0.32.0
  - @atproto/bsky@0.5.10

## 0.7.10

### Patch Changes

- Updated dependencies [[`3459596`](https://github.com/bluesky-social/atproto/commit/3459596f6f5fa684ae616249deaec6e7a39700bd)]:
  - @atproto/api@0.31.3
  - @atproto/bsky@0.5.9
  - @atproto/ozone@0.14.3
  - @atproto/pds@0.5.59

## 0.7.9

### Patch Changes

- Updated dependencies [[`0264f20`](https://github.com/bluesky-social/atproto/commit/0264f20f515311158427f87909b45b84d1d441c8), [`f0653de`](https://github.com/bluesky-social/atproto/commit/f0653de696169e16dc003f11877b9eb0ae6533c0), [`ff86b0a`](https://github.com/bluesky-social/atproto/commit/ff86b0afd322048ba0ff141d2a3da4e6c19ed368), [`413f04f`](https://github.com/bluesky-social/atproto/commit/413f04f60dc776db280568e4ec1be129d8694bab), [`b4dac06`](https://github.com/bluesky-social/atproto/commit/b4dac063aba56e4be8085d0da3888c7bc55e6102), [`a704f10`](https://github.com/bluesky-social/atproto/commit/a704f10c040a989244cfa578e65f006ff7de0f83), [`d152ca3`](https://github.com/bluesky-social/atproto/commit/d152ca369314c0d42d3fe2dc6db2d6ec1a7863b1), [`a704f10`](https://github.com/bluesky-social/atproto/commit/a704f10c040a989244cfa578e65f006ff7de0f83), [`e9fbdab`](https://github.com/bluesky-social/atproto/commit/e9fbdab8e2302e3e01ea923c2db5ee4d7ff33681), [`695eb1e`](https://github.com/bluesky-social/atproto/commit/695eb1e97d79769dd8c20204a4bc3a1f4729ff97), [`a704f10`](https://github.com/bluesky-social/atproto/commit/a704f10c040a989244cfa578e65f006ff7de0f83), [`9c64255`](https://github.com/bluesky-social/atproto/commit/9c64255ee3634a97b60e90bc402052e29cca6612), [`a44c12d`](https://github.com/bluesky-social/atproto/commit/a44c12d63d3aa72cc78b367f37b186606b1caa8b), [`5c3979b`](https://github.com/bluesky-social/atproto/commit/5c3979b3466bf7df0a0a4f2291000491affc31b9), [`a65dc6a`](https://github.com/bluesky-social/atproto/commit/a65dc6a807af0184d68e5d275e9f5d93579cebfc), [`7e9def8`](https://github.com/bluesky-social/atproto/commit/7e9def8d2076a9859487593c01f11cd35f25a8e7)]:
  - @atproto/ozone@0.14.2
  - @atproto/api@0.31.2
  - @atproto/bsky@0.5.8
  - @atproto/pds@0.5.58
  - @atproto/xrpc-server@0.13.12
  - @atproto/sync@0.4.26

## 0.7.8

### Patch Changes

- Updated dependencies [[`b43dd14`](https://github.com/bluesky-social/atproto/commit/b43dd14e0b1ca2aff9d6470d9a5d726c9be301fb), [`3b93b6f`](https://github.com/bluesky-social/atproto/commit/3b93b6f2bcfde14c0e69a45a80d0967aa3032f93), [`57b7a37`](https://github.com/bluesky-social/atproto/commit/57b7a375f571bf7f42709f93f98d3f9bd000fb6d), [`3fb2578`](https://github.com/bluesky-social/atproto/commit/3fb2578a59813b3183fb1e443120e25a43ab4aba), [`4ca55db`](https://github.com/bluesky-social/atproto/commit/4ca55dbc6d9e04d721fc14abffb73ce33158e002)]:
  - @atproto/bsky@0.5.7
  - @atproto/api@0.31.1
  - @atproto/ozone@0.14.1

## 0.7.7

### Patch Changes

- [#5802](https://github.com/bluesky-social/atproto/pull/5802) [`d930c3b`](https://github.com/bluesky-social/atproto/commit/d930c3b6b401df7085b8e85f3fc83dbbc3e28605) Thanks [@foysalit](https://github.com/foysalit)! - Retire moderation subject statistics and count-based filters. Legacy count-based
  sorts fall back to last reported time.
- Updated dependencies [[`dd74699`](https://github.com/bluesky-social/atproto/commit/dd74699050a2ef0049736466e45c13842b71e0b9), [`b30ea73`](https://github.com/bluesky-social/atproto/commit/b30ea7305be8df27524ed70d4af7f246014194c2), [`d930c3b`](https://github.com/bluesky-social/atproto/commit/d930c3b6b401df7085b8e85f3fc83dbbc3e28605), [`211c9e8`](https://github.com/bluesky-social/atproto/commit/211c9e8acceccca2e983b7bc8ebfc0756664c956), [`bae981e`](https://github.com/bluesky-social/atproto/commit/bae981e238a7bc192b52a53c14f051a76a9f5507)]:
  - @atproto/bsky@0.5.6
  - @atproto/xrpc-server@0.13.11
  - @atproto/pds@0.5.57
  - @atproto/ozone@0.14.0
  - @atproto/api@0.31.0
  - @atproto/sync@0.4.25

## 0.7.6

### Patch Changes

- [#5835](https://github.com/bluesky-social/atproto/pull/5835) [`1ec24ff`](https://github.com/bluesky-social/atproto/commit/1ec24ff2a123e3ea9d125d0dea950a8ee3adfca4) Thanks [@gcwill70](https://github.com/gcwill70)! - Support local Atmosphere record hydration and backlinks, and seed reusable moderation fixtures.
- Updated dependencies [[`39d702c`](https://github.com/bluesky-social/atproto/commit/39d702c851d469d7340fc0c5946959063769f849), [`0849c24`](https://github.com/bluesky-social/atproto/commit/0849c24d492a9286e90c1734f2483d6ed7423d73), [`7f619af`](https://github.com/bluesky-social/atproto/commit/7f619aff86f452f1ac2320b6926d88a8968b319d), [`1033419`](https://github.com/bluesky-social/atproto/commit/103341946f8bdb2abb5409866b234ad17812f7b8), [`1ec24ff`](https://github.com/bluesky-social/atproto/commit/1ec24ff2a123e3ea9d125d0dea950a8ee3adfca4), [`870a534`](https://github.com/bluesky-social/atproto/commit/870a5346d0e9374cb99e60bf88a98c27d3d34cfe), [`c03fb8d`](https://github.com/bluesky-social/atproto/commit/c03fb8dde754508529f82b80d626332198f33f44), [`7a46712`](https://github.com/bluesky-social/atproto/commit/7a467120982d9ff1559afeb3a26989dad5877d17), [`fe343a1`](https://github.com/bluesky-social/atproto/commit/fe343a1b90c1de470a45b0469628a9e75e7d883f)]:
  - @atproto/pds@0.5.56
  - @atproto/bsky@0.5.5
  - @atproto/ozone@0.13.0
  - @atproto/bsync@0.1.9
  - @atproto/xrpc-server@0.13.10
  - @atproto/sync@0.4.24

## 0.7.5

### Patch Changes

- Updated dependencies [[`0f77a7d`](https://github.com/bluesky-social/atproto/commit/0f77a7d61ef22f47e7c14138aa2e040346ac6316), [`896c727`](https://github.com/bluesky-social/atproto/commit/896c727632798ca14a68009c8d052321cd8b3c44)]:
  - @atproto/bsky@0.5.4

## 0.7.4

### Patch Changes

- Updated dependencies [[`bce6f7e`](https://github.com/bluesky-social/atproto/commit/bce6f7e45897fc7c0f8217c412b54adbae36b774), [`d4f2c91`](https://github.com/bluesky-social/atproto/commit/d4f2c919697d37af8f411f724e12b8ce2b88f922), [`8c841f6`](https://github.com/bluesky-social/atproto/commit/8c841f6e73c8365c2dfe816c0613aa9c50490361)]:
  - @atproto/ozone@0.12.3
  - @atproto/api@0.30.3
  - @atproto/bsky@0.5.3
  - @atproto/pds@0.5.55
  - @atproto/lex-schema@0.2.11
  - @atproto/common-web@0.5.17
  - @atproto/lex-client@0.4.2
  - @atproto/sync@0.4.23
  - @atproto/xrpc-server@0.13.9
  - @atproto/bsync@0.1.8
  - @atproto/identity@0.5.23
  - @atproto/lexicon@0.7.19

## 0.7.3

### Patch Changes

- Updated dependencies [[`8f12ce8`](https://github.com/bluesky-social/atproto/commit/8f12ce8bb8f5963bff137e100ec50a8f4b3739ae), [`7b640e8`](https://github.com/bluesky-social/atproto/commit/7b640e8fee709d22a0d62262068db0ddb3106741), [`9537a65`](https://github.com/bluesky-social/atproto/commit/9537a659a9d85bbeef1bb423fcb4be9d2e618ff2), [`43b0be2`](https://github.com/bluesky-social/atproto/commit/43b0be2fa15e49479c11254101a056e9da137c84), [`ba75afa`](https://github.com/bluesky-social/atproto/commit/ba75afad9fab6d1f5c207b1b5d12a7ecfc5b379d), [`b794e18`](https://github.com/bluesky-social/atproto/commit/b794e186bc81ce979d29de18f3ca9ab03b7e3d29)]:
  - @atproto/bsky@0.5.2
  - @atproto/api@0.30.2
  - @atproto/ozone@0.12.2
  - @atproto/pds@0.5.54
  - @atproto/identity@0.5.22
  - @atproto/sync@0.4.22

## 0.7.2

### Patch Changes

- [#5786](https://github.com/bluesky-social/atproto/pull/5786) [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Depend on the `@atproto/lex-*` packages that `@atproto/lex` re-exports instead of `@atproto/lex`, which also installs the lexicon codegen tooling
- Updated dependencies [[`ee68c93`](https://github.com/bluesky-social/atproto/commit/ee68c9389ebec337d6af37fe373cfb506184040e), [`86c0b36`](https://github.com/bluesky-social/atproto/commit/86c0b362c5a044b8ca3a380438ae09735b3cf16e), [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545), [`7aa8e7e`](https://github.com/bluesky-social/atproto/commit/7aa8e7e9e1422f053447879def4d4cf92a05adbb), [`34dbe24`](https://github.com/bluesky-social/atproto/commit/34dbe242ce104b824e195862f97c6a250b444d18), [`7aa8e7e`](https://github.com/bluesky-social/atproto/commit/7aa8e7e9e1422f053447879def4d4cf92a05adbb), [`d38661d`](https://github.com/bluesky-social/atproto/commit/d38661dacd8afb19a2eb87eb8aa7e40656b37c92), [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545), [`799d2b9`](https://github.com/bluesky-social/atproto/commit/799d2b9e65845e1ff484717a933d16b069ba267e), [`11f52c5`](https://github.com/bluesky-social/atproto/commit/11f52c5588279d159ab12404a1b323731a467fdd), [`07c25d4`](https://github.com/bluesky-social/atproto/commit/07c25d410d4f4ad8f6ec80fc14efa0dd8ec55545)]:
  - @atproto/pds@0.5.53
  - @atproto/bsky@0.5.1
  - @atproto/lex-client@0.4.1
  - @atproto/lex-schema@0.2.10
  - @atproto/ozone@0.12.1
  - @atproto/sync@0.4.21
  - @atproto/api@0.30.1
  - @atproto/xrpc-server@0.13.8
  - @atproto/common-web@0.5.16
  - @atproto/identity@0.5.21
  - @atproto/bsync@0.1.7
  - @atproto/lexicon@0.7.18

## 0.7.1

### Patch Changes

- Updated dependencies [[`8060c82`](https://github.com/bluesky-social/atproto/commit/8060c82624aae800ce030d2c2096771c77e1fcad), [`bbfb9ce`](https://github.com/bluesky-social/atproto/commit/bbfb9ce8e9ed56380c766b66249d4c6b20b5f1a5), [`c2b5ce3`](https://github.com/bluesky-social/atproto/commit/c2b5ce39ebf1c33857595340a87551800689e8fd), [`e040958`](https://github.com/bluesky-social/atproto/commit/e0409585e6c5a82fd3fd0197c9d54fca74708bf7), [`a2dd244`](https://github.com/bluesky-social/atproto/commit/a2dd244d6072216735198db5777909d014b0638e), [`cde5838`](https://github.com/bluesky-social/atproto/commit/cde58383753aaf31f25c088e1219bc3378089a44), [`d6e1945`](https://github.com/bluesky-social/atproto/commit/d6e1945e095da70e0b188d5c6684a5797ce9ee8c), [`8562b17`](https://github.com/bluesky-social/atproto/commit/8562b172775167593fdf4d82cf4e0242d9d0189b), [`861d677`](https://github.com/bluesky-social/atproto/commit/861d677b6e908c7fd3f7f83a6d8dfed9c68896da), [`bbfb9ce`](https://github.com/bluesky-social/atproto/commit/bbfb9ce8e9ed56380c766b66249d4c6b20b5f1a5), [`d6e1945`](https://github.com/bluesky-social/atproto/commit/d6e1945e095da70e0b188d5c6684a5797ce9ee8c), [`15aacf4`](https://github.com/bluesky-social/atproto/commit/15aacf4299dc84a650d906e3aa6e82bde1b828d8)]:
  - @atproto/bsky@0.5.0
  - @atproto/ozone@0.12.0
  - @atproto/api@0.30.0

## 0.7.0

### Minor Changes

- [#5748](https://github.com/bluesky-social/atproto/pull/5748) [`87faedd`](https://github.com/bluesky-social/atproto/commit/87faeddd9cc708e520e3c9e1d2c0486e84a1b931) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Group new-post notifications across accounts in All while keeping individual posts separate in Activity.
  
  Add a notification grouping compute-time histogram with sub-millisecond buckets and an algorithm label.
  
  Track the number of dataplane notification fetches per grouped notifications response.
  
  Rename `notificationsV2MaxReads` to `notificationsV2MaxFetches` and `BSKY_NOTIFICATIONS_V2_MAX_READS` to `BSKY_NOTIFICATIONS_V2_MAX_FETCHES`.

### Patch Changes

- Updated dependencies [[`3bfd00f`](https://github.com/bluesky-social/atproto/commit/3bfd00f484dc144482c82a4ed248adc49e6be769), [`87faedd`](https://github.com/bluesky-social/atproto/commit/87faeddd9cc708e520e3c9e1d2c0486e84a1b931), [`54f54ea`](https://github.com/bluesky-social/atproto/commit/54f54ea831f37fe9f722844177f7e1bed8ae8bdc), [`6ed6fe3`](https://github.com/bluesky-social/atproto/commit/6ed6fe39dded20f1e8995042135fba83b31d7b26), [`03a76ee`](https://github.com/bluesky-social/atproto/commit/03a76ee15e4acc123dc45446fc7b6fa46ba0e64e), [`ea28612`](https://github.com/bluesky-social/atproto/commit/ea286121ab421e320bf70f7e5a5dbb82c4c8b15e), [`78b3e20`](https://github.com/bluesky-social/atproto/commit/78b3e206286a3a02ef6693f2a66b4fa234532fbd), [`1c8c3a3`](https://github.com/bluesky-social/atproto/commit/1c8c3a3a8ea27a060f38cda71172339aa1728113), [`3bfd00f`](https://github.com/bluesky-social/atproto/commit/3bfd00f484dc144482c82a4ed248adc49e6be769), [`b33e55b`](https://github.com/bluesky-social/atproto/commit/b33e55b4aa5e4b3b031a2830856300350d9ef798)]:
  - @atproto/bsky@0.4.0
  - @atproto/ozone@0.11.0
  - @atproto/api@0.29.6
  - @atproto/pds@0.5.52
  - @atproto/bsync@0.1.6
  - @atproto/xrpc-server@0.13.7
  - @atproto/sync@0.4.20
  - @atproto/lex@0.4.4

## 0.6.36

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.5.51

## 0.6.35

### Patch Changes

- Updated dependencies [[`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b), [`33c23e0`](https://github.com/bluesky-social/atproto/commit/33c23e0e8aefd43c974851707ae071f9cd1e7322), [`943170b`](https://github.com/bluesky-social/atproto/commit/943170bd390705fbb16920688f8f09ec7078a59b)]:
  - @atproto/pds@0.5.50
  - @atproto/ozone@0.10.10
  - @atproto/api@0.29.5
  - @atproto/bsky@0.3.13
  - @atproto/bsync@0.1.5
  - @atproto/lex@0.4.3
  - @atproto/sync@0.4.19

## 0.6.34

### Patch Changes

- Updated dependencies [[`ef3ad34`](https://github.com/bluesky-social/atproto/commit/ef3ad349e89dd3812f89acd6a41c25f43eb178f0)]:
  - @atproto/api@0.29.4
  - @atproto/bsky@0.3.12
  - @atproto/ozone@0.10.9

## 0.6.33

### Patch Changes

- Updated dependencies [[`b931b5e`](https://github.com/bluesky-social/atproto/commit/b931b5e1b703e335a434b3b9d51db17c48aa4a57), [`4744b4a`](https://github.com/bluesky-social/atproto/commit/4744b4a2c0d17fed6bf063f2a86bd3b3875ddf1f)]:
  - @atproto/bsky@0.3.11
  - @atproto/ozone@0.10.8
  - @atproto/pds@0.5.49
  - @atproto/xrpc-server@0.13.6
  - @atproto/sync@0.4.18

## 0.6.32

### Patch Changes

- Updated dependencies [[`123b4e2`](https://github.com/bluesky-social/atproto/commit/123b4e2c76ba25cbcc4833490fbac12cfa237abf)]:
  - @atproto/api@0.29.3
  - @atproto/bsky@0.3.10
  - @atproto/ozone@0.10.7
  - @atproto/pds@0.5.48

## 0.6.31

### Patch Changes

- [#5578](https://github.com/bluesky-social/atproto/pull/5578) [`3938b8a`](https://github.com/bluesky-social/atproto/commit/3938b8a5139f11ec1b5671471416e797f087ac3c) Thanks [@ds-boyce](https://github.com/ds-boyce)! - Fix mock replies to store only strong references
- Updated dependencies [[`9a4011b`](https://github.com/bluesky-social/atproto/commit/9a4011bca5c97baf41228e46d52e633d0a5b69aa), [`f8a8186`](https://github.com/bluesky-social/atproto/commit/f8a8186acf883dc96819d5f698a6241598984c17), [`5c62247`](https://github.com/bluesky-social/atproto/commit/5c622471bb4e330792594d80cb4fd0bc4564a8ff), [`c1aa9ab`](https://github.com/bluesky-social/atproto/commit/c1aa9ab240958b35fbb5367585775cac4cc9e11a)]:
  - @atproto/ozone@0.10.6
  - @atproto/api@0.29.2
  - @atproto/bsky@0.3.9
  - @atproto/pds@0.5.47

## 0.6.30

### Patch Changes

- Updated dependencies [[`bbd530d`](https://github.com/bluesky-social/atproto/commit/bbd530d4407b95d06862daa04616506568233ae8)]:
  - @atproto/bsky@0.3.8

## 0.6.29

### Patch Changes

- [#5708](https://github.com/bluesky-social/atproto/pull/5708) [`0e60f3f`](https://github.com/bluesky-social/atproto/commit/0e60f3f007cbd9812975489f0da19bf7613da831) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Require patched Undici versions for direct dependencies and versioned dispatchers.
- Updated dependencies [[`0e60f3f`](https://github.com/bluesky-social/atproto/commit/0e60f3f007cbd9812975489f0da19bf7613da831)]:
  - @atproto/bsky@0.3.7
  - @atproto/ozone@0.10.5
  - @atproto/pds@0.5.46
  - @atproto/identity@0.5.20
  - @atproto/sync@0.4.17
  - @atproto/lex@0.4.2

## 0.6.28

### Patch Changes

- Updated dependencies [[`8eac4b0`](https://github.com/bluesky-social/atproto/commit/8eac4b0c0e11170171a1978123078f0a0b17ddd3), [`400777b`](https://github.com/bluesky-social/atproto/commit/400777b959dce1d81dd639392b1f270dca329f37)]:
  - @atproto/identity@0.5.19
  - @atproto/ozone@0.10.4
  - @atproto/bsky@0.3.6
  - @atproto/pds@0.5.45
  - @atproto/sync@0.4.16

## 0.6.27

### Patch Changes

- Updated dependencies [[`33a5ccc`](https://github.com/bluesky-social/atproto/commit/33a5ccc99d55e135d4e68ad1928fe75a23091bb2), [`53d307b`](https://github.com/bluesky-social/atproto/commit/53d307b614120947d7a11687e9bd0868c1c02dd1), [`bb7a1c7`](https://github.com/bluesky-social/atproto/commit/bb7a1c7c1f04c29213f9c0107653748bf05c06aa)]:
  - @atproto/ozone@0.10.3
  - @atproto/api@0.29.1
  - @atproto/bsky@0.3.5
  - @atproto/pds@0.5.44

## 0.6.26

### Patch Changes

- Updated dependencies []:
  - @atproto/bsky@0.3.4
  - @atproto/identity@0.5.18
  - @atproto/ozone@0.10.2
  - @atproto/pds@0.5.43
  - @atproto/sync@0.4.15
  - @atproto/lex@0.4.1

## 0.6.25

### Patch Changes

- Updated dependencies [[`063542d`](https://github.com/bluesky-social/atproto/commit/063542dcb0e9367004dc241bc68d29c7d0ec294c), [`a2840e2`](https://github.com/bluesky-social/atproto/commit/a2840e277d5ed0d01b97fd4d2427b676e6c90bf2), [`1a99766`](https://github.com/bluesky-social/atproto/commit/1a99766791d15cf62e8508cf2b5abc8e9bbb25aa)]:
  - @atproto/pds@0.5.42
  - @atproto/ozone@0.10.1
  - @atproto/api@0.29.0
  - @atproto/bsky@0.3.3

## 0.6.24

### Patch Changes

- Updated dependencies [[`8f324e2`](https://github.com/bluesky-social/atproto/commit/8f324e2293f438bd436c4324efb43237dfcbc4fe), [`58f14d6`](https://github.com/bluesky-social/atproto/commit/58f14d60273b1ccb7f187b882624c9e2045aed59), [`3380a6c`](https://github.com/bluesky-social/atproto/commit/3380a6c2f80b127de8ac13e7202760c9532a1398), [`9f66a7e`](https://github.com/bluesky-social/atproto/commit/9f66a7e54b030700c03eda0bdbf35ffe756f4cd8)]:
  - @atproto/bsky@0.3.2
  - @atproto/ozone@0.10.0
  - @atproto/api@0.28.1
  - @atproto/pds@0.5.41

## 0.6.23

### Patch Changes

- Updated dependencies [[`9354e5d`](https://github.com/bluesky-social/atproto/commit/9354e5d9b12ebf1add5ebccf36596031992abc1a), [`9354e5d`](https://github.com/bluesky-social/atproto/commit/9354e5d9b12ebf1add5ebccf36596031992abc1a)]:
  - @atproto/bsky@0.3.1

## 0.6.22

### Patch Changes

- Updated dependencies [[`95a4cd5`](https://github.com/bluesky-social/atproto/commit/95a4cd57f958d981d5648e964e9aa584150c47b5), [`68c6502`](https://github.com/bluesky-social/atproto/commit/68c6502d832bffe5c51944477d3fead3e2d5c6d3), [`5218d17`](https://github.com/bluesky-social/atproto/commit/5218d179dcbf8b6bdb5ecc8120e42d4ed9926ef8), [`0623725`](https://github.com/bluesky-social/atproto/commit/0623725e07aa372d45fb82b9f26b285cef38bd20), [`95a4cd5`](https://github.com/bluesky-social/atproto/commit/95a4cd57f958d981d5648e964e9aa584150c47b5), [`5816c4f`](https://github.com/bluesky-social/atproto/commit/5816c4fefe896422c59f3de9f0602528c64bea82), [`d630dcd`](https://github.com/bluesky-social/atproto/commit/d630dcdf2f4974eea0ec3d9047340a7d53d0016e), [`ee471a4`](https://github.com/bluesky-social/atproto/commit/ee471a48599480bba0ee1a1d7d29e7ca0ccf248c)]:
  - @atproto/bsky@0.3.0
  - @atproto/api@0.28.0
  - @atproto/ozone@0.9.2

## 0.6.21

### Patch Changes

- Updated dependencies [[`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`9eeaa86`](https://github.com/bluesky-social/atproto/commit/9eeaa86a279a4dc9d0e80e653a385bd1d62896d1), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`127575e`](https://github.com/bluesky-social/atproto/commit/127575ec56c86c74cce986d2376e4009c3434a55), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`388dac9`](https://github.com/bluesky-social/atproto/commit/388dac9f7fdfa5ba8e4af08217b4afdc30d993ee), [`7c90f02`](https://github.com/bluesky-social/atproto/commit/7c90f0216c9fc2dbe8b3c1b193d34f2138c2a26c), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2), [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2)]:
  - @atproto/bsky@0.2.3
  - @atproto/ozone@0.9.1
  - @atproto/pds@0.5.40
  - @atproto/lex@0.4.0
  - @atproto/api@0.27.1
  - @atproto/syntax@0.7.7
  - @atproto/sync@0.4.14
  - @atproto/xrpc-server@0.13.5
  - @atproto/bsync@0.1.4
  - @atproto/common-web@0.5.15
  - @atproto/lexicon@0.7.17
  - @atproto/identity@0.5.17

## 0.6.20

### Patch Changes

- Updated dependencies [[`2db2f9d`](https://github.com/bluesky-social/atproto/commit/2db2f9d9cc619906d4cde3284d512c87bf26b9e7), [`32f8e45`](https://github.com/bluesky-social/atproto/commit/32f8e454f199f4355574e452f660098a55365706), [`b05cf65`](https://github.com/bluesky-social/atproto/commit/b05cf65ad24cbe76d79ce40795be3e5f5e1af67b)]:
  - @atproto/ozone@0.9.0
  - @atproto/api@0.27.0
  - @atproto/pds@0.5.39
  - @atproto/bsky@0.2.2

## 0.6.19

### Patch Changes

- [#5643](https://github.com/bluesky-social/atproto/pull/5643) [`0bac60a`](https://github.com/bluesky-social/atproto/commit/0bac60a9ce84d05253a58b92a90ea12d6249c18c) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Add histograms for raw notification items fetched and returned by grouped notifications.
  
  Make notifications V2 raw fetch limits, read count, and related-view item limit configurable.
- Updated dependencies [[`f882504`](https://github.com/bluesky-social/atproto/commit/f88250427e91402d6142bf908074ac6e368c455d), [`7184ed7`](https://github.com/bluesky-social/atproto/commit/7184ed74423e1d976ceb9e57310d2983c90c2f18), [`dff8990`](https://github.com/bluesky-social/atproto/commit/dff8990f2fd409a0e78309f64e18e7ad36befcaf), [`f882504`](https://github.com/bluesky-social/atproto/commit/f88250427e91402d6142bf908074ac6e368c455d), [`8c05fa0`](https://github.com/bluesky-social/atproto/commit/8c05fa00d32e912bc75f4481274ca74ff4c8e6b0), [`0bac60a`](https://github.com/bluesky-social/atproto/commit/0bac60a9ce84d05253a58b92a90ea12d6249c18c)]:
  - @atproto/bsky@0.2.1
  - @atproto/api@0.26.0
  - @atproto/ozone@0.8.0

## 0.6.18

### Patch Changes

- Updated dependencies [[`d70b673`](https://github.com/bluesky-social/atproto/commit/d70b673be6bce3b6f4d7478254e359913a101c18), [`647cb41`](https://github.com/bluesky-social/atproto/commit/647cb412576f1ba92c63aa00c71743cb400bdf8d), [`5e0e11d`](https://github.com/bluesky-social/atproto/commit/5e0e11db6d42758e4fb763bcbfb6d2affdf7b2e9), [`a6f5a3c`](https://github.com/bluesky-social/atproto/commit/a6f5a3c7f5e294e96971810d61f23b8f5998a5e2), [`ba08e05`](https://github.com/bluesky-social/atproto/commit/ba08e05d86f7cdb71ea11d2b620ac2d7eec6b532), [`647cb41`](https://github.com/bluesky-social/atproto/commit/647cb412576f1ba92c63aa00c71743cb400bdf8d), [`c137c3b`](https://github.com/bluesky-social/atproto/commit/c137c3bc3cfbe96fab6886112a0599c2af518feb), [`cffb239`](https://github.com/bluesky-social/atproto/commit/cffb239f483be851f3eb0e09243d4739f5bc9cd0), [`5e0e11d`](https://github.com/bluesky-social/atproto/commit/5e0e11db6d42758e4fb763bcbfb6d2affdf7b2e9), [`976ebfb`](https://github.com/bluesky-social/atproto/commit/976ebfb1f1c0feea00d12e3eedbcaca2a690a030), [`cffb239`](https://github.com/bluesky-social/atproto/commit/cffb239f483be851f3eb0e09243d4739f5bc9cd0), [`5e0e11d`](https://github.com/bluesky-social/atproto/commit/5e0e11db6d42758e4fb763bcbfb6d2affdf7b2e9), [`ba08e05`](https://github.com/bluesky-social/atproto/commit/ba08e05d86f7cdb71ea11d2b620ac2d7eec6b532), [`5e0e11d`](https://github.com/bluesky-social/atproto/commit/5e0e11db6d42758e4fb763bcbfb6d2affdf7b2e9), [`dbb0bb5`](https://github.com/bluesky-social/atproto/commit/dbb0bb54a6228021b4169a82a3e8dbe38b42fd4c), [`647cb41`](https://github.com/bluesky-social/atproto/commit/647cb412576f1ba92c63aa00c71743cb400bdf8d), [`ba08e05`](https://github.com/bluesky-social/atproto/commit/ba08e05d86f7cdb71ea11d2b620ac2d7eec6b532), [`647cb41`](https://github.com/bluesky-social/atproto/commit/647cb412576f1ba92c63aa00c71743cb400bdf8d), [`5e0e11d`](https://github.com/bluesky-social/atproto/commit/5e0e11db6d42758e4fb763bcbfb6d2affdf7b2e9), [`647cb41`](https://github.com/bluesky-social/atproto/commit/647cb412576f1ba92c63aa00c71743cb400bdf8d)]:
  - @atproto/api@0.25.0
  - @atproto/bsky@0.2.0
  - @atproto/ozone@0.7.0

## 0.6.17

### Patch Changes

- Updated dependencies [[`94e3838`](https://github.com/bluesky-social/atproto/commit/94e3838ea3bb1785a1989931a815b62b2057e5db), [`648f7c9`](https://github.com/bluesky-social/atproto/commit/648f7c9ebff13a51341977abd7fe2f5b603a2783), [`6831a2b`](https://github.com/bluesky-social/atproto/commit/6831a2bc6041039bef670b37da624ccb164b6231), [`6831a2b`](https://github.com/bluesky-social/atproto/commit/6831a2bc6041039bef670b37da624ccb164b6231)]:
  - @atproto/api@0.24.3
  - @atproto/bsky@0.1.7

## 0.6.16

### Patch Changes

- Updated dependencies [[`f069327`](https://github.com/bluesky-social/atproto/commit/f0693271583923f38d827b4d4387d065e2cb8be7)]:
  - @atproto/api@0.24.2
  - @atproto/ozone@0.6.2
  - @atproto/bsky@0.1.6

## 0.6.15

### Patch Changes

- Updated dependencies [[`b023046`](https://github.com/bluesky-social/atproto/commit/b023046f9266b8755ad9b44928032426bb05599e), [`2ee3a27`](https://github.com/bluesky-social/atproto/commit/2ee3a27d7095c836d51a077330174900f5c0e8ee)]:
  - @atproto/api@0.24.1
  - @atproto/ozone@0.6.1
  - @atproto/bsky@0.1.5

## 0.6.14

### Patch Changes

- Updated dependencies [[`3013430`](https://github.com/bluesky-social/atproto/commit/3013430ed7433edd4c70d2970428d0ab803f6e85), [`38b10d1`](https://github.com/bluesky-social/atproto/commit/38b10d1b870a6a8f5da0eff32a136caadadd0184)]:
  - @atproto/ozone@0.6.0
  - @atproto/api@0.24.0
  - @atproto/pds@0.5.38
  - @atproto/bsky@0.1.4
  - @atproto/bsync@0.1.3

## 0.6.13

### Patch Changes

- Updated dependencies [[`6570e75`](https://github.com/bluesky-social/atproto/commit/6570e750752eeabc8d81f9571d1dff378921e42c)]:
  - @atproto/bsky@0.1.3

## 0.6.12

### Patch Changes

- [#5595](https://github.com/bluesky-social/atproto/pull/5595) [`db3e7ad`](https://github.com/bluesky-social/atproto/commit/db3e7adc4bac5fc5e7f8632c8b9d64477d431a4b) Thanks [@estrattonbailey](https://github.com/estrattonbailey)! - Restrict getFeed passthrough headers to allowlisted feed generators
- Updated dependencies [[`3312992`](https://github.com/bluesky-social/atproto/commit/3312992fe2cb7ebc009fe4b1f4cc6bc7518b19db), [`8fbdf78`](https://github.com/bluesky-social/atproto/commit/8fbdf7885af60020cf218cef2f6d92923b38c864), [`a3bf283`](https://github.com/bluesky-social/atproto/commit/a3bf283c1ae1de683ff04872ff022035d21f9efc), [`2ac7cb5`](https://github.com/bluesky-social/atproto/commit/2ac7cb5dff0a443ff04220abb6e84821687f61d1), [`cb81a0f`](https://github.com/bluesky-social/atproto/commit/cb81a0f43fd1707d6a4722de37f25f1228a7390c), [`8fbdf78`](https://github.com/bluesky-social/atproto/commit/8fbdf7885af60020cf218cef2f6d92923b38c864), [`8fbdf78`](https://github.com/bluesky-social/atproto/commit/8fbdf7885af60020cf218cef2f6d92923b38c864), [`db3e7ad`](https://github.com/bluesky-social/atproto/commit/db3e7adc4bac5fc5e7f8632c8b9d64477d431a4b), [`8fbdf78`](https://github.com/bluesky-social/atproto/commit/8fbdf7885af60020cf218cef2f6d92923b38c864), [`3312992`](https://github.com/bluesky-social/atproto/commit/3312992fe2cb7ebc009fe4b1f4cc6bc7518b19db), [`3312992`](https://github.com/bluesky-social/atproto/commit/3312992fe2cb7ebc009fe4b1f4cc6bc7518b19db), [`db3e7ad`](https://github.com/bluesky-social/atproto/commit/db3e7adc4bac5fc5e7f8632c8b9d64477d431a4b)]:
  - @atproto/bsky@0.1.2
  - @atproto/api@0.23.2

## 0.6.11

### Patch Changes

- Updated dependencies [[`a257997`](https://github.com/bluesky-social/atproto/commit/a25799716c061e84586687b2c533eaedbd09c05f), [`38e2dc8`](https://github.com/bluesky-social/atproto/commit/38e2dc8eea64d4077155cf5bbdb84965d5c6dbf6)]:
  - @atproto/ozone@0.5.2
  - @atproto/api@0.23.1
  - @atproto/bsky@0.1.1

## 0.6.10

### Patch Changes

- [#5572](https://github.com/bluesky-social/atproto/pull/5572) [`0ecd50b`](https://github.com/bluesky-social/atproto/commit/0ecd50b23dffce229ce671d1fac95dd647d06d10) Thanks [@foysalit](https://github.com/foysalit)! - Seed Alice and Bob with adult birthdates and full age assurance in the local development environment.
- Updated dependencies [[`cd736b3`](https://github.com/bluesky-social/atproto/commit/cd736b3dbbec957cf4eaa7e67fa5b8be8f8ae04e), [`f8ed258`](https://github.com/bluesky-social/atproto/commit/f8ed25853dc91a16639decfaee2e0dcbb60808cd), [`61c915a`](https://github.com/bluesky-social/atproto/commit/61c915a4b7304720496975a07f2f35d38a23bcd4), [`3cd9fa6`](https://github.com/bluesky-social/atproto/commit/3cd9fa6013efad3ab57704ae804952be097e5d26), [`13b7cb0`](https://github.com/bluesky-social/atproto/commit/13b7cb000d7358a570be46854a93e441c8fa791e), [`e8b89ff`](https://github.com/bluesky-social/atproto/commit/e8b89ff4c211a10519b54bd83eb64950035942c3), [`a6561d5`](https://github.com/bluesky-social/atproto/commit/a6561d54227756876a0901e4a87675df17972d32), [`9ce8595`](https://github.com/bluesky-social/atproto/commit/9ce85957ce98c4b8a4ab6b51e0c24c4cd213d464)]:
  - @atproto/api@0.23.0
  - @atproto/bsky@0.1.0
  - @atproto/ozone@0.5.1
  - @atproto/pds@0.5.37
  - @atproto/crypto@0.5.7
  - @atproto/lexicon@0.7.16
  - @atproto/sync@0.4.13
  - @atproto/identity@0.5.16
  - @atproto/xrpc-server@0.13.4
  - @atproto/bsync@0.1.2
  - @atproto/common-web@0.5.14
  - @atproto/lex@0.3.14

## 0.6.9

### Patch Changes

- [#5562](https://github.com/bluesky-social/atproto/pull/5562) [`f632a35`](https://github.com/bluesky-social/atproto/commit/f632a35e8641644022bf430c6e3b34b1382cab55) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove the need to provide a `plcRotationKey` secret when and override is provided

- [#5562](https://github.com/bluesky-social/atproto/pull/5562) [`f632a35`](https://github.com/bluesky-social/atproto/commit/f632a35e8641644022bf430c6e3b34b1382cab55) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `TestPds.create` accepts optional `PDS.create` overrides as a second argument.
- Updated dependencies [[`4c725e6`](https://github.com/bluesky-social/atproto/commit/4c725e670ae67adf0711d08b53108be054e9dcf3), [`f632a35`](https://github.com/bluesky-social/atproto/commit/f632a35e8641644022bf430c6e3b34b1382cab55), [`af8c350`](https://github.com/bluesky-social/atproto/commit/af8c3501cd32e82cf8128683445656aa6708608d), [`5019f55`](https://github.com/bluesky-social/atproto/commit/5019f5537317ee75ad4527db212bc27c3085fe67), [`f632a35`](https://github.com/bluesky-social/atproto/commit/f632a35e8641644022bf430c6e3b34b1382cab55), [`af8c350`](https://github.com/bluesky-social/atproto/commit/af8c3501cd32e82cf8128683445656aa6708608d), [`f5f0aab`](https://github.com/bluesky-social/atproto/commit/f5f0aab4cf3046de3dddd9251a07003d29e3c0be), [`b3d7c33`](https://github.com/bluesky-social/atproto/commit/b3d7c3391e50e4ae9e1b1cbfc9d561c8693507e7), [`136e214`](https://github.com/bluesky-social/atproto/commit/136e2145b893773a94e9620df37be5215cdb57a3), [`7a85798`](https://github.com/bluesky-social/atproto/commit/7a857989751ae31518509d69ab7194a922064f3d), [`f5f0aab`](https://github.com/bluesky-social/atproto/commit/f5f0aab4cf3046de3dddd9251a07003d29e3c0be), [`f632a35`](https://github.com/bluesky-social/atproto/commit/f632a35e8641644022bf430c6e3b34b1382cab55), [`b3d7c33`](https://github.com/bluesky-social/atproto/commit/b3d7c3391e50e4ae9e1b1cbfc9d561c8693507e7), [`136e214`](https://github.com/bluesky-social/atproto/commit/136e2145b893773a94e9620df37be5215cdb57a3)]:
  - @atproto/api@0.22.0
  - @atproto/bsky@0.0.282
  - @atproto/pds@0.5.36
  - @atproto/bsync@0.1.1
  - @atproto/common-web@0.5.13
  - @atproto/crypto@0.5.6
  - @atproto/identity@0.5.15
  - @atproto/lexicon@0.7.15
  - @atproto/ozone@0.5.0
  - @atproto/sync@0.4.12
  - @atproto/xrpc-server@0.13.3
  - @atproto/lex@0.3.13

## 0.6.8

### Patch Changes

- [#5517](https://github.com/bluesky-social/atproto/pull/5517) [`4dba111`](https://github.com/bluesky-social/atproto/commit/4dba11136a4a04a76dbb678135aacfe944f8d15b) Thanks [@foysalit](https://github.com/foysalit)! - Add a video invalidator for purging transcoded video content after blob takedowns.

- [#5510](https://github.com/bluesky-social/atproto/pull/5510) [`78b0162`](https://github.com/bluesky-social/atproto/commit/78b0162cf38090bb9bffeb6c9dbd5218fefb46e3) Thanks [@danielroe](https://github.com/danielroe)! - Write the test port allocator's owner file atomically so a concurrent sweep cannot delete it while it is still empty.

- [#5391](https://github.com/bluesky-social/atproto/pull/5391) [`30f8149`](https://github.com/bluesky-social/atproto/commit/30f8149e629f9afc3fe41cf66bd8482954d7c052) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove `dotenv` dependency
- Updated dependencies [[`7870a59`](https://github.com/bluesky-social/atproto/commit/7870a59c0b0aa5955ba3b663f9e095350f50e194), [`4dba111`](https://github.com/bluesky-social/atproto/commit/4dba11136a4a04a76dbb678135aacfe944f8d15b), [`f210723`](https://github.com/bluesky-social/atproto/commit/f21072353415b4362c90f1dd013f014d6cdadca5), [`421111e`](https://github.com/bluesky-social/atproto/commit/421111e98031d2f8780cc37887d66c5f6659cda8), [`d442d03`](https://github.com/bluesky-social/atproto/commit/d442d037d33d68061df6b44d4269b5ee7309c66f), [`e801c39`](https://github.com/bluesky-social/atproto/commit/e801c39fea8903c6381fd72abd65add426ddcf93), [`2480187`](https://github.com/bluesky-social/atproto/commit/2480187c9554ff161227480dd6c0bcaf5e7e3921), [`210907c`](https://github.com/bluesky-social/atproto/commit/210907c801d281c6b83c92bf94c888b2dc3d531f), [`1eafad7`](https://github.com/bluesky-social/atproto/commit/1eafad71c4f5f8ffc2b6c35ad9f704994d1cd3c4), [`2e583a4`](https://github.com/bluesky-social/atproto/commit/2e583a4ed26659923b2a1effd952fce937f0feeb), [`1884e15`](https://github.com/bluesky-social/atproto/commit/1884e1589f3507c4316f46174f151b3eff3c4b63), [`f86aaa6`](https://github.com/bluesky-social/atproto/commit/f86aaa615b4372c1634011337e42247690d77c5a), [`88f32da`](https://github.com/bluesky-social/atproto/commit/88f32dac103908d1fff0461815afe57b72cb3338), [`d3ceb6b`](https://github.com/bluesky-social/atproto/commit/d3ceb6bbcad0f1a5c9b8daa2c81a4b4259c96e1d), [`9c76c34`](https://github.com/bluesky-social/atproto/commit/9c76c3422ed0c5369871633d2c4ed67a2f61ae33), [`3e58d0b`](https://github.com/bluesky-social/atproto/commit/3e58d0bafdb873b86df25ebf2cf941e256dcf697), [`30f8149`](https://github.com/bluesky-social/atproto/commit/30f8149e629f9afc3fe41cf66bd8482954d7c052)]:
  - @atproto/pds@0.5.35
  - @atproto/ozone@0.4.3
  - @atproto/api@0.21.0
  - @atproto/bsky@0.0.281
  - @atproto/xrpc-server@0.13.2
  - @atproto/bsync@0.1.0
  - @atproto/identity@0.5.14
  - @atproto/sync@0.4.11
  - @atproto/lex@0.3.12

## 0.6.7

### Patch Changes

- [#5504](https://github.com/bluesky-social/atproto/pull/5504) [`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d) Thanks [@devinivy](https://github.com/devinivy)! - Keep localhost identity resolution working against `@atproto/identity`'s new
  safe default.
- Updated dependencies [[`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d), [`09d0932`](https://github.com/bluesky-social/atproto/commit/09d09322f31947b1f559ca47047bca3da127e301), [`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d), [`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d), [`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d), [`ac0989b`](https://github.com/bluesky-social/atproto/commit/ac0989bf9e16affd4aa919df8609b12f4ee8cd65)]:
  - @atproto/bsky@0.0.280
  - @atproto/pds@0.5.34
  - @atproto/identity@0.5.13
  - @atproto/ozone@0.4.2
  - @atproto/sync@0.4.10
  - @atproto/lex@0.3.11

## 0.6.6

### Patch Changes

- Updated dependencies [[`0287dce`](https://github.com/bluesky-social/atproto/commit/0287dcece76c2c2453406cb3b51591ce0f983a98), [`fe4087e`](https://github.com/bluesky-social/atproto/commit/fe4087ecb7a7cc53c7081c9f97d49121e5251c36), [`7277010`](https://github.com/bluesky-social/atproto/commit/727701085829daf8e0440253346b5e70fc3810ad)]:
  - @atproto/ozone@0.4.1
  - @atproto/api@0.20.44
  - @atproto/bsky@0.0.279
  - @atproto/bsync@0.0.44
  - @atproto/common-web@0.5.12
  - @atproto/crypto@0.5.5
  - @atproto/identity@0.5.12
  - @atproto/lexicon@0.7.14
  - @atproto/pds@0.5.33
  - @atproto/sync@0.4.9
  - @atproto/xrpc-server@0.13.1
  - @atproto/lex@0.3.10

## 0.6.5

### Patch Changes

- [#5426](https://github.com/bluesky-social/atproto/pull/5426) [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222) Thanks [@bigmoves](https://github.com/bigmoves)! - Migrate Ozone onto `@atproto/lex`.

  Ozone was the last package still generating its server stack with
  `lex gen-server`. It now uses `lex build` like `pds` and `bsky`, and the legacy
  `src/lexicon` tree is gone:

  - All 95 route registrations moved from `server.<ns>.<method>()` to
    `server.add(schema, …)` from `@atproto/xrpc-server`.
  - `AtpAgent` is replaced by `Client`; `CredentialSession` by `PasswordSession`
    from `@atproto/lex-password-session`.
  - Kysely schema types, config and auth credentials now carry the branded
    scalars (`DidString`, `DatetimeString`, `AtUriString`, `UriString`), so
    route params flow into the database and back out into views without casts.

  `@atproto/api` and `@atproto/lexicon` move to `devDependencies` (the test suites
  still drive the legacy client), and `@atproto/xrpc` and `@atproto/lex-cli` are
  dropped entirely.

  Two behaviour changes worth noting, both from validating against the Lexicon
  schemas rather than the legacy runtime:

  - The AT Proto data model has no floating-point numbers, and the legacy stack
    accepted them anyway. A non-integer number in an `unknown` field — for
    example a float stored in a `tools.ozone.setting` value — is now rejected at
    input validation. Reads are unaffected, since the server is configured with
    `validateResponse: false`.
  - A value whose shape contradicts the Lexicon is now rejected by schema
    validation before a route's own validators run, so the reported error is the
    schema's (`Expected object value type …`) rather than the application's.

  `BlobDiverter` and the OAuth-preferences proxy previously threw `XRPCError` from
  `@atproto/xrpc` to signal retryability to `retryHttp`. They now throw
  `UpstreamHttpError`, which extends `XRPCError` from `@atproto/xrpc-server` so
  that an error escaping a handler still carries its upstream status and message
  instead of collapsing into a generic 500.

- [#5426](https://github.com/bluesky-social/atproto/pull/5426) [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222) Thanks [@bigmoves](https://github.com/bigmoves)! - Use stronger types (`UriString`, `DidString`, ...) for service properties

- [#5473](https://github.com/bluesky-social/atproto/pull/5473) [`cae15d9`](https://github.com/bluesky-social/atproto/commit/cae15d9fd007206878d51f990b321a508b3044b7) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Add a `BSKY_FEED_GEN_SKELETON_TIMEOUT` option, bounding feed generator skeleton requests. Defaults to 5s, lowered from the previously hardcoded 10s.

- [#5484](https://github.com/bluesky-social/atproto/pull/5484) [`14bd634`](https://github.com/bluesky-social/atproto/commit/14bd63433726fb2acf1b77358710950341f4b949) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Fan out notification read timestamps through bsync and prevent older timestamps from replacing newer ones.

- [#5421](https://github.com/bluesky-social/atproto/pull/5421) [`5c154f9`](https://github.com/bluesky-social/atproto/commit/5c154f9c5173e7823a5353eab92207508a7dea99) Thanks [@foysalit](https://github.com/foysalit)! - Add `getClient()` method on `TestOzone` class

- Updated dependencies [[`a8d3893`](https://github.com/bluesky-social/atproto/commit/a8d38932747a662f2b6f45c1838807efa3341c9e), [`8a4631a`](https://github.com/bluesky-social/atproto/commit/8a4631a47ce6791b3868f06d1c930aa21327748c), [`ffcb7c5`](https://github.com/bluesky-social/atproto/commit/ffcb7c54e4dcedb10eed9175fbc939761462bca6), [`60c4395`](https://github.com/bluesky-social/atproto/commit/60c439595101fbcbe612463e6f23200590c5daaf), [`908cd55`](https://github.com/bluesky-social/atproto/commit/908cd559d57c207ed0a67c8fbbb8be6091dd7534), [`328a4a8`](https://github.com/bluesky-social/atproto/commit/328a4a86a999357eeae12a6da897bf686b4da88e), [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222), [`04dc5ab`](https://github.com/bluesky-social/atproto/commit/04dc5ab09b4439779d254a5478c8ea3a19c44189), [`f0d4877`](https://github.com/bluesky-social/atproto/commit/f0d4877a03dc8ede0d3e9a36d5b72ada63b5d2e0), [`a058557`](https://github.com/bluesky-social/atproto/commit/a0585579f000dc489b5524b02955fdca1de6665c), [`f7fe823`](https://github.com/bluesky-social/atproto/commit/f7fe8237f6cc83da45c1494ca90c94c4b2a65a23), [`9a72c51`](https://github.com/bluesky-social/atproto/commit/9a72c515b1886256f05b1e28d61e5a1caade1d74), [`5c154f9`](https://github.com/bluesky-social/atproto/commit/5c154f9c5173e7823a5353eab92207508a7dea99), [`ff99ec0`](https://github.com/bluesky-social/atproto/commit/ff99ec0a35e3b2b91cb8fb8fef780abb623a1f90), [`cae15d9`](https://github.com/bluesky-social/atproto/commit/cae15d9fd007206878d51f990b321a508b3044b7), [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222), [`14bd634`](https://github.com/bluesky-social/atproto/commit/14bd63433726fb2acf1b77358710950341f4b949), [`80d391a`](https://github.com/bluesky-social/atproto/commit/80d391a2b5762b1c50037303f77f73db345bec1e), [`5c154f9`](https://github.com/bluesky-social/atproto/commit/5c154f9c5173e7823a5353eab92207508a7dea99), [`222f4bc`](https://github.com/bluesky-social/atproto/commit/222f4bc600fb89c75fafee95ef3c837b1721601e), [`59f4a42`](https://github.com/bluesky-social/atproto/commit/59f4a42d20f87fa24ea7b0bd923df9c133a5d2b5), [`db6e2e7`](https://github.com/bluesky-social/atproto/commit/db6e2e70d1168c1a2fcf068ec42eaac6fd1702d5), [`80d391a`](https://github.com/bluesky-social/atproto/commit/80d391a2b5762b1c50037303f77f73db345bec1e), [`715caf1`](https://github.com/bluesky-social/atproto/commit/715caf130a9347b36b9cbdf479ae5d6113e030c6), [`328a4a8`](https://github.com/bluesky-social/atproto/commit/328a4a86a999357eeae12a6da897bf686b4da88e), [`ed0b7d3`](https://github.com/bluesky-social/atproto/commit/ed0b7d38811bb24952a3f1da988b02e39934d222), [`263eaa3`](https://github.com/bluesky-social/atproto/commit/263eaa3e41d8d7328c5a7376e06b1e398156e9b7), [`7068a65`](https://github.com/bluesky-social/atproto/commit/7068a65638f8d4664083555f402c5a10c47af460), [`0f3ea4b`](https://github.com/bluesky-social/atproto/commit/0f3ea4b86fbb4ec9869d219bae0d4d57ef019427), [`ffcb7c5`](https://github.com/bluesky-social/atproto/commit/ffcb7c54e4dcedb10eed9175fbc939761462bca6)]:
  - @atproto/ozone@0.4.0
  - @atproto/xrpc-server@0.13.0
  - @atproto/bsky@0.0.278
  - @atproto/api@0.20.43
  - @atproto/bsync@0.0.43
  - @atproto/lex@0.3.9
  - @atproto/pds@0.5.32
  - @atproto/syntax@0.7.6
  - @atproto/sync@0.4.8
  - @atproto/common-web@0.5.11
  - @atproto/lexicon@0.7.13
  - @atproto/identity@0.5.11

## 0.6.4

### Patch Changes

- Updated dependencies []:
  - @atproto/lex@0.3.8
  - @atproto/xrpc-server@0.12.7
  - @atproto/bsky@0.0.277
  - @atproto/ozone@0.3.1
  - @atproto/pds@0.5.31
  - @atproto/sync@0.4.7

## 0.6.3

### Patch Changes

- Updated dependencies [[`79d911f`](https://github.com/bluesky-social/atproto/commit/79d911fc2bd7c6d9b1a6810e00e81d964b72a4ab), [`d6296a1`](https://github.com/bluesky-social/atproto/commit/d6296a1cfdb40a773319cb59061300e4e8e52f26), [`1307a87`](https://github.com/bluesky-social/atproto/commit/1307a874f656a63d751d80ae4945580ce92ea4f5), [`ea95a97`](https://github.com/bluesky-social/atproto/commit/ea95a97c620ba062b6c2ad531a202ece61316e89), [`615ac2a`](https://github.com/bluesky-social/atproto/commit/615ac2a8cc72cd475dc4f06f743f2514d8afc6e0), [`c400731`](https://github.com/bluesky-social/atproto/commit/c400731969775d220ade8cc55b0892018bdf8514), [`f2c33aa`](https://github.com/bluesky-social/atproto/commit/f2c33aa4a72c95762c2708cf02acbfab7ddd2b5a), [`760fb12`](https://github.com/bluesky-social/atproto/commit/760fb12a080c87cdfd0dae42ae833bad8bc20886), [`02f6e22`](https://github.com/bluesky-social/atproto/commit/02f6e227bbb35da2596c476fdf2711d14036ef0b), [`6af9f14`](https://github.com/bluesky-social/atproto/commit/6af9f141d18c1f41a04828af8256567d5f17a35e)]:
  - @atproto/lex@0.3.7
  - @atproto/bsky@0.0.276
  - @atproto/xrpc-server@0.12.6
  - @atproto/api@0.20.42
  - @atproto/pds@0.5.30
  - @atproto/ozone@0.3.0
  - @atproto/syntax@0.7.5
  - @atproto/sync@0.4.6
  - @atproto/bsync@0.0.42
  - @atproto/common-web@0.5.10
  - @atproto/lexicon@0.7.12
  - @atproto/identity@0.5.10

## 0.6.2

### Patch Changes

- Updated dependencies [[`b2d9a77`](https://github.com/bluesky-social/atproto/commit/b2d9a7715e00472b45ef6db2dc07f1e16be5bccd), [`924bb41`](https://github.com/bluesky-social/atproto/commit/924bb410ed9fa4a60d3ed623d8fd40aef310b142), [`aff31c8`](https://github.com/bluesky-social/atproto/commit/aff31c815dd69168f3529e667e8bc6e61272bc63), [`cded706`](https://github.com/bluesky-social/atproto/commit/cded70638b908c49961faa957892ed76b292c1b5), [`066e1b4`](https://github.com/bluesky-social/atproto/commit/066e1b4d669eee5dfaa4f7aefb986bbf722c5629), [`1f3f67c`](https://github.com/bluesky-social/atproto/commit/1f3f67c4b5bac19cc226b24f55d90ffd431d0d72), [`5c3b7c9`](https://github.com/bluesky-social/atproto/commit/5c3b7c9c87efa4d48d41bc55af61f5b1f1e04920)]:
  - @atproto/pds@0.5.29
  - @atproto/api@0.20.41
  - @atproto/bsky@0.0.275
  - @atproto/ozone@0.2.29
  - @atproto/xrpc-server@0.12.5
  - @atproto/sync@0.4.5

## 0.6.1

### Patch Changes

- [#5379](https://github.com/bluesky-social/atproto/pull/5379) [`6dac4dd`](https://github.com/bluesky-social/atproto/commit/6dac4dd01fa766c069b0eeab9dc55d3ae6297075) Thanks [@ds-boyce](https://github.com/ds-boyce)! - Expose canonical OP thread numbering on feed items.

- Updated dependencies [[`c26b463`](https://github.com/bluesky-social/atproto/commit/c26b463a36124deb14b8d56ad1810eeddaa129cc), [`54edd67`](https://github.com/bluesky-social/atproto/commit/54edd671ebf3fd66ea88822fdb58c2a96e6140e5), [`b31485e`](https://github.com/bluesky-social/atproto/commit/b31485ec5012f543fd60304df9a1684fac4e3dea), [`898c469`](https://github.com/bluesky-social/atproto/commit/898c469cf568b941f38f9c3371997a513ac05cfa), [`05305a7`](https://github.com/bluesky-social/atproto/commit/05305a7a18fc830262a23850dd659e8e98db0149), [`68aaad8`](https://github.com/bluesky-social/atproto/commit/68aaad8ce22b3e58e768980ccb5e3556a6d71b23), [`898c469`](https://github.com/bluesky-social/atproto/commit/898c469cf568b941f38f9c3371997a513ac05cfa), [`c7f39c5`](https://github.com/bluesky-social/atproto/commit/c7f39c527758ffd5b21b896fac494ecf7e69aa37), [`7f87e4a`](https://github.com/bluesky-social/atproto/commit/7f87e4a761ec6f3e0c25da25d0bc44b198b4bf80), [`898c469`](https://github.com/bluesky-social/atproto/commit/898c469cf568b941f38f9c3371997a513ac05cfa), [`6dac4dd`](https://github.com/bluesky-social/atproto/commit/6dac4dd01fa766c069b0eeab9dc55d3ae6297075), [`898c469`](https://github.com/bluesky-social/atproto/commit/898c469cf568b941f38f9c3371997a513ac05cfa)]:
  - @atproto/api@0.20.40
  - @atproto/bsky@0.0.274
  - @atproto/pds@0.5.28
  - @atproto/bsync@0.0.41
  - @atproto/ozone@0.2.28
  - @atproto/sync@0.4.4
  - @atproto/xrpc-server@0.12.4
  - @atproto/lex@0.3.6

## 0.6.0

### Minor Changes

- [#5359](https://github.com/bluesky-social/atproto/pull/5359) [`aadb103`](https://github.com/bluesky-social/atproto/commit/aadb10349497d7c6b6ce5641dbbb1fd940dd5b12) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Remove the unused `likesSeed` test fixture.

### Patch Changes

- [#5369](https://github.com/bluesky-social/atproto/pull/5369) [`bd32a32`](https://github.com/bluesky-social/atproto/commit/bd32a32d7103258cdcfd470e9434611ac8f6349b) Thanks [@amckinley](https://github.com/amckinley)! - Serialize stale test-port reservation sweeps and remove owner files left by terminated workers.

- [#5367](https://github.com/bluesky-social/atproto/pull/5367) [`63826b9`](https://github.com/bluesky-social/atproto/commit/63826b9d6dc73061fc4b930e5563f4b64c358c10) Thanks [@amckinley](https://github.com/amckinley)! - Reserve test server ports across processes to prevent parallel test workers from selecting the same port.

- Updated dependencies [[`098cdd7`](https://github.com/bluesky-social/atproto/commit/098cdd7dcf11fc0421278dd768f286ee80399e4f), [`b2de0ee`](https://github.com/bluesky-social/atproto/commit/b2de0ee1ccb70fac69be90037751ea30daa37e3f), [`aa72025`](https://github.com/bluesky-social/atproto/commit/aa720259cd62362f5ea0a6a8314a42cdc24e6681), [`ed2317e`](https://github.com/bluesky-social/atproto/commit/ed2317e2ce974d63c24f977cd40579badc1e639f), [`5c31425`](https://github.com/bluesky-social/atproto/commit/5c31425e79c46e435e9d87285461e745247ea818), [`aadb103`](https://github.com/bluesky-social/atproto/commit/aadb10349497d7c6b6ce5641dbbb1fd940dd5b12), [`063dba4`](https://github.com/bluesky-social/atproto/commit/063dba438f8edab8ccf9650559ba0839f20ca639)]:
  - @atproto/pds@0.5.27
  - @atproto/api@0.20.39
  - @atproto/bsky@0.0.273
  - @atproto/ozone@0.2.27
  - @atproto/sync@0.4.3
  - @atproto/xrpc-server@0.12.3

## 0.5.44

### Patch Changes

- [#5305](https://github.com/bluesky-social/atproto/pull/5305) [`fca9bd8`](https://github.com/bluesky-social/atproto/commit/fca9bd8fd3384a1f45f9540654edac8db774aecb) Thanks [@bigmoves](https://github.com/bigmoves)! - Simplify branding color customization to match the redesigned OAuth UI. Each color is a single RGB value (`primary`, `error`, `warning`, `info`, `success`). Only `primary` gets a foreground (`--primary-foreground`), now computed automatically as black or white — whichever has the higher WCAG 2.1 contrast against `primary`. It can no longer be overridden or tuned.

  BREAKING (`@atproto/oauth-provider`): The `light`, `dark`, `contrastSaturation`, and all `{name}Contrast` / `{name}Hue` options are removed from `branding.colors` (only the flat `{name}` colors remain). `buildCustomizationCss` now emits `--branding-color-{name}` for each configured color plus a computed `--branding-color-primary-contrast`; it no longer emits any `--branding-color-{name}-hue`, the non-primary `--branding-color-{name}-contrast`, or the global `--contrast-sat`. Deployments that previously set an explicit primary foreground should instead choose a `primary` color that yields the desired foreground under the WCAG contrast computation.

  BREAKING (`@atproto/pds`): The `PDS_LIGHT_COLOR`, `PDS_DARK_COLOR`, `PDS_CONTRAST_SATURATION`, `PDS_{PRIMARY,ERROR,WARNING,INFO,SUCCESS}_COLOR_CONTRAST`, and `PDS_{PRIMARY,ERROR,WARNING,INFO,SUCCESS}_COLOR_HUE` environment variables are removed.

- Updated dependencies [[`fca9bd8`](https://github.com/bluesky-social/atproto/commit/fca9bd8fd3384a1f45f9540654edac8db774aecb), [`c2c31c7`](https://github.com/bluesky-social/atproto/commit/c2c31c7cffcacd37149e5ace02cf1cdfffb1472c), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`fca9bd8`](https://github.com/bluesky-social/atproto/commit/fca9bd8fd3384a1f45f9540654edac8db774aecb), [`1bde0b0`](https://github.com/bluesky-social/atproto/commit/1bde0b0e1205abb49d254d5deba28e29e42a93e2), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86), [`b66870d`](https://github.com/bluesky-social/atproto/commit/b66870d5a1efbcfa0cc07498c7cfcf3f0f243e86)]:
  - @atproto/pds@0.5.26
  - @atproto/bsky@0.0.272
  - @atproto/bsync@0.0.40
  - @atproto/ozone@0.2.26
  - @atproto/sync@0.4.2
  - @atproto/xrpc-server@0.12.2
  - @atproto/lex@0.3.5

## 0.5.43

### Patch Changes

- Updated dependencies [[`8b55a4a`](https://github.com/bluesky-social/atproto/commit/8b55a4ab69c24e5038f67c479b3b9953666ea0c2), [`8bf8f6b`](https://github.com/bluesky-social/atproto/commit/8bf8f6b1faa625af9e924bec83c69ad709fc9a22), [`8b55a4a`](https://github.com/bluesky-social/atproto/commit/8b55a4ab69c24e5038f67c479b3b9953666ea0c2), [`8145a99`](https://github.com/bluesky-social/atproto/commit/8145a999e03219e846ae4773ec66f0de72939511), [`c677bf3`](https://github.com/bluesky-social/atproto/commit/c677bf393d666bd20fc89c7386448f06375aba9c), [`675953e`](https://github.com/bluesky-social/atproto/commit/675953e8c0ac5154baf7c5fd0b84aba01559a879)]:
  - @atproto/pds@0.5.25
  - @atproto/syntax@0.7.4
  - @atproto/bsync@0.0.39
  - @atproto/ozone@0.2.25
  - @atproto/bsky@0.0.271
  - @atproto/api@0.20.38
  - @atproto/common-web@0.5.9
  - @atproto/lexicon@0.7.11
  - @atproto/sync@0.4.1
  - @atproto/lex@0.3.4
  - @atproto/xrpc-server@0.12.1
  - @atproto/identity@0.5.9

## 0.5.42

### Patch Changes

- [#5301](https://github.com/bluesky-social/atproto/pull/5301) [`8c07338`](https://github.com/bluesky-social/atproto/commit/8c07338232aa69427aa65322a555f70e0211d6d7) Thanks [@43081j](https://github.com/43081j)! - Switch from destructured default imports to named imports of CommonJS dependencies.

- Updated dependencies [[`5a222b0`](https://github.com/bluesky-social/atproto/commit/5a222b05da5f9c0d32d41fb1c4437ea188aa2c32), [`6a3d607`](https://github.com/bluesky-social/atproto/commit/6a3d6073cb66c527b5b109242049c85c36b9658c), [`ee4a0cf`](https://github.com/bluesky-social/atproto/commit/ee4a0cf0ebb3e078a014bef882720f46aca5cb89), [`2cbbb5d`](https://github.com/bluesky-social/atproto/commit/2cbbb5d16ccb1597e0391aa674349f795b404b8b), [`d12f6ac`](https://github.com/bluesky-social/atproto/commit/d12f6ac6e2cb2590446bf9f2051287bac058c092), [`29dcbc0`](https://github.com/bluesky-social/atproto/commit/29dcbc091ca72cb9dda7a2cea846f3eb4bfcef6c), [`a8186e7`](https://github.com/bluesky-social/atproto/commit/a8186e7cdb5ea3d8a88c2e9283d742de1bc0bba6), [`d12f6ac`](https://github.com/bluesky-social/atproto/commit/d12f6ac6e2cb2590446bf9f2051287bac058c092), [`8c07338`](https://github.com/bluesky-social/atproto/commit/8c07338232aa69427aa65322a555f70e0211d6d7), [`d12f6ac`](https://github.com/bluesky-social/atproto/commit/d12f6ac6e2cb2590446bf9f2051287bac058c092)]:
  - @atproto/xrpc-server@0.12.0
  - @atproto/lex@0.3.3
  - @atproto/syntax@0.7.3
  - @atproto/bsky@0.0.270
  - @atproto/api@0.20.37
  - @atproto/ozone@0.2.24
  - @atproto/sync@0.4.0
  - @atproto/bsync@0.0.38
  - @atproto/pds@0.5.24
  - @atproto/common-web@0.5.8
  - @atproto/lexicon@0.7.10
  - @atproto/identity@0.5.8

## 0.5.41

### Patch Changes

- Updated dependencies [[`c8399b6`](https://github.com/bluesky-social/atproto/commit/c8399b6b051377be66f660105b14646a1c2fa460)]:
  - @atproto/xrpc-server@0.11.13
  - @atproto/lex@0.3.2
  - @atproto/pds@0.5.23
  - @atproto/common-web@0.5.7
  - @atproto/bsky@0.0.269
  - @atproto/ozone@0.2.23
  - @atproto/sync@0.3.15
  - @atproto/bsync@0.0.37
  - @atproto/api@0.20.36
  - @atproto/identity@0.5.7
  - @atproto/lexicon@0.7.9

## 0.5.40

### Patch Changes

- Updated dependencies [[`de201df`](https://github.com/bluesky-social/atproto/commit/de201dfd8e50a945b085e88c8face3a2e8cefc3c), [`84781a9`](https://github.com/bluesky-social/atproto/commit/84781a9958357e1f208ff0100cee050c5b42298b), [`f5de51f`](https://github.com/bluesky-social/atproto/commit/f5de51fb56d33a8be02c4e660b3af276673c615c), [`ccb57ef`](https://github.com/bluesky-social/atproto/commit/ccb57ef6f015dcdc33fdfdc9c4cf048711acad01), [`44c6cef`](https://github.com/bluesky-social/atproto/commit/44c6cef5fc8333090e9123f752c941c54b3ce164), [`d3bbeb5`](https://github.com/bluesky-social/atproto/commit/d3bbeb5fe87f8c389c2f18abd2bc055ef916a63a), [`080aedf`](https://github.com/bluesky-social/atproto/commit/080aedf11258ed102a83a7c19dfdbf8dfbdf546d), [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a)]:
  - @atproto/ozone@0.2.22
  - @atproto/api@0.20.35
  - @atproto/bsky@0.0.268
  - @atproto/pds@0.5.22
  - @atproto/lexicon@0.7.8
  - @atproto/xrpc-server@0.11.12
  - @atproto/sync@0.3.14
  - @atproto/lex@0.3.1

## 0.5.39

### Patch Changes

- Updated dependencies [[`102503c`](https://github.com/bluesky-social/atproto/commit/102503c0781e3605ac725adf5c94893870f7d2f7), [`5c5df26`](https://github.com/bluesky-social/atproto/commit/5c5df26bdeed22a06aa08e0463b76ad19be59ed8)]:
  - @atproto/bsky@0.0.267
  - @atproto/api@0.20.34
  - @atproto/ozone@0.2.21

## 0.5.38

### Patch Changes

- Updated dependencies [[`5d6dae2`](https://github.com/bluesky-social/atproto/commit/5d6dae261032033eb4c818944208b9342c1d49d4)]:
  - @atproto/bsky@0.0.266
  - @atproto/api@0.20.33
  - @atproto/ozone@0.2.20

## 0.5.37

### Patch Changes

- Updated dependencies [[`e133a65`](https://github.com/bluesky-social/atproto/commit/e133a65cba992e6429d4526dc3e7cfe8bf87426f), [`e133a65`](https://github.com/bluesky-social/atproto/commit/e133a65cba992e6429d4526dc3e7cfe8bf87426f)]:
  - @atproto/bsky@0.0.265
  - @atproto/api@0.20.32
  - @atproto/ozone@0.2.19

## 0.5.36

### Patch Changes

- Updated dependencies [[`7fab73c`](https://github.com/bluesky-social/atproto/commit/7fab73c931d608730bbad6275184ec60259042aa), [`3358df6`](https://github.com/bluesky-social/atproto/commit/3358df61caab20c4258ea7673121a03236993d7b), [`7fab73c`](https://github.com/bluesky-social/atproto/commit/7fab73c931d608730bbad6275184ec60259042aa)]:
  - @atproto/bsky@0.0.264
  - @atproto/xrpc-server@0.11.11
  - @atproto/api@0.20.31
  - @atproto/pds@0.5.21
  - @atproto/ozone@0.2.18
  - @atproto/sync@0.3.13

## 0.5.35

### Patch Changes

- Updated dependencies [[`ac691c7`](https://github.com/bluesky-social/atproto/commit/ac691c7df9555df939076ed7b506329129ce2841), [`5baa874`](https://github.com/bluesky-social/atproto/commit/5baa87496f4d68cba980c2e1011c67ec19c94190)]:
  - @atproto/bsky@0.0.263
  - @atproto/pds@0.5.20

## 0.5.34

### Patch Changes

- Updated dependencies [[`f8267c3`](https://github.com/bluesky-social/atproto/commit/f8267c3ada1645a2472c81c1ba95157466108b6e), [`38ee7f0`](https://github.com/bluesky-social/atproto/commit/38ee7f08da0dcfe65202e46f2127b6a39b096e2f)]:
  - @atproto/lex@0.3.0
  - @atproto/api@0.20.30
  - @atproto/bsky@0.0.262
  - @atproto/xrpc-server@0.11.10
  - @atproto/pds@0.5.19
  - @atproto/sync@0.3.12
  - @atproto/ozone@0.2.17

## 0.5.33

### Patch Changes

- Updated dependencies [[`33f4416`](https://github.com/bluesky-social/atproto/commit/33f441661ffb28bcceef161c9ce381320ff7bb6f)]:
  - @atproto/api@0.20.29
  - @atproto/bsky@0.0.261
  - @atproto/ozone@0.2.16

## 0.5.32

### Patch Changes

- [#5236](https://github.com/bluesky-social/atproto/pull/5236) [`d6b4379`](https://github.com/bluesky-social/atproto/commit/d6b4379eb4be0c1c6dcb28ac59084f2329a97a94) Thanks [@devinivy](https://github.com/devinivy)! - defer service handle resolution to entryway when configured, allowing PDS_SERVICE_HANDLE_DOMAINS to match the entryway's domains

- Updated dependencies [[`652016a`](https://github.com/bluesky-social/atproto/commit/652016ad57dca26f43b7f79167ecbfcabd5cbd4d), [`29adc81`](https://github.com/bluesky-social/atproto/commit/29adc81fc7925dbb0ce68c638e8092e9c4601a99), [`e408d11`](https://github.com/bluesky-social/atproto/commit/e408d11e723e3d232bcbfdb7247301273138cec6), [`cdc0faa`](https://github.com/bluesky-social/atproto/commit/cdc0faa5b57fe965b8ebb73a92462a01b464e7ef), [`d6b4379`](https://github.com/bluesky-social/atproto/commit/d6b4379eb4be0c1c6dcb28ac59084f2329a97a94), [`349693e`](https://github.com/bluesky-social/atproto/commit/349693e63865a5ba88e56a2b760d9e4ad39fe730)]:
  - @atproto/ozone@0.2.15
  - @atproto/bsky@0.0.260
  - @atproto/pds@0.5.18
  - @atproto/lex@0.2.3
  - @atproto/sync@0.3.11

## 0.5.31

### Patch Changes

- Updated dependencies [[`7505dd4`](https://github.com/bluesky-social/atproto/commit/7505dd4acb0d3940620025a0b75a69221e62e6fe), [`9e1da84`](https://github.com/bluesky-social/atproto/commit/9e1da84cc00a1cc5b453705539a2766403f3ee55)]:
  - @atproto/bsky@0.0.259
  - @atproto/syntax@0.7.2
  - @atproto/pds@0.5.17
  - @atproto/api@0.20.28
  - @atproto/bsync@0.0.36
  - @atproto/common-web@0.5.6
  - @atproto/lexicon@0.7.7
  - @atproto/ozone@0.2.14
  - @atproto/sync@0.3.10
  - @atproto/lex@0.2.2
  - @atproto/xrpc-server@0.11.9
  - @atproto/identity@0.5.6

## 0.5.30

### Patch Changes

- Updated dependencies [[`bd2b7b6`](https://github.com/bluesky-social/atproto/commit/bd2b7b6b5b56585b763a8dc505ba6d27369454c3)]:
  - @atproto/bsky@0.0.258

## 0.5.29

### Patch Changes

- Updated dependencies [[`68ed54d`](https://github.com/bluesky-social/atproto/commit/68ed54d875e10d0f1db52b8a4e5b191a5650d25b)]:
  - @atproto/bsky@0.0.257

## 0.5.28

### Patch Changes

- Updated dependencies [[`af43bdb`](https://github.com/bluesky-social/atproto/commit/af43bdb6f13e8191bd1f4b47957c023851aa2415)]:
  - @atproto/bsky@0.0.256

## 0.5.27

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`bd0d2ce`](https://github.com/bluesky-social/atproto/commit/bd0d2cea00e6739cb9efc0f80a808ee76bd7b112), [`729ffaf`](https://github.com/bluesky-social/atproto/commit/729ffaf03a7ff484294dd682e1af349c2073f6d2), [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f), [`dc9525a`](https://github.com/bluesky-social/atproto/commit/dc9525a844c336597fa5d2ccb958606c7a1df83e), [`9b05af9`](https://github.com/bluesky-social/atproto/commit/9b05af9168fb11131160980a373415262aadf549)]:
  - @atproto/pds@0.5.16
  - @atproto/api@0.20.27
  - @atproto/xrpc-server@0.11.8
  - @atproto/common-web@0.5.5
  - @atproto/identity@0.5.5
  - @atproto/lex@0.2.1
  - @atproto/lexicon@0.7.6
  - @atproto/crypto@0.5.4
  - @atproto/syntax@0.7.1
  - @atproto/bsync@0.0.35
  - @atproto/ozone@0.2.13
  - @atproto/bsky@0.0.255
  - @atproto/sync@0.3.9

## 0.5.26

### Patch Changes

- Updated dependencies [[`d1be0ce`](https://github.com/bluesky-social/atproto/commit/d1be0cead444ef95e64cac5ea5318edbec9d8112), [`963b944`](https://github.com/bluesky-social/atproto/commit/963b9440190c7e59abc0c05de70ecea9cab6fe37), [`6b493b7`](https://github.com/bluesky-social/atproto/commit/6b493b77f56b7de47f5eb91d29f726cdc7794e46), [`d1be0ce`](https://github.com/bluesky-social/atproto/commit/d1be0cead444ef95e64cac5ea5318edbec9d8112), [`963b944`](https://github.com/bluesky-social/atproto/commit/963b9440190c7e59abc0c05de70ecea9cab6fe37), [`d79f6d5`](https://github.com/bluesky-social/atproto/commit/d79f6d59a073c05cc37bd0d1482beeea482b67ed), [`1497fea`](https://github.com/bluesky-social/atproto/commit/1497fea9c975e46e56fd99914fba2ad96affa934)]:
  - @atproto/syntax@0.7.0
  - @atproto/lex@0.2.0
  - @atproto/api@0.20.26
  - @atproto/xrpc-server@0.11.7
  - @atproto/bsky@0.0.254
  - @atproto/bsync@0.0.34
  - @atproto/common-web@0.5.4
  - @atproto/lexicon@0.7.5
  - @atproto/ozone@0.2.12
  - @atproto/pds@0.5.15
  - @atproto/sync@0.3.8
  - @atproto/identity@0.5.4

## 0.5.25

### Patch Changes

- Updated dependencies [[`4f1e203`](https://github.com/bluesky-social/atproto/commit/4f1e20387bb2a212e263590ac7a3458e8f939091), [`f6409db`](https://github.com/bluesky-social/atproto/commit/f6409dbcefdd5565b1ba23c52dc71ec7e791e2e9)]:
  - @atproto/pds@0.5.14
  - @atproto/bsky@0.0.253
  - @atproto/api@0.20.25
  - @atproto/ozone@0.2.11

## 0.5.24

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- Updated dependencies [[`28a0b58`](https://github.com/bluesky-social/atproto/commit/28a0b588147863eaef948cd2bb8fc0f19d08cda9), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`85baa2d`](https://github.com/bluesky-social/atproto/commit/85baa2dac9819288f8a4af12c8831a24c80669d5), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto/syntax@0.6.4
  - @atproto/bsky@0.0.252
  - @atproto/identity@0.5.3
  - @atproto/xrpc-server@0.11.6
  - @atproto/common-web@0.5.3
  - @atproto/lex@0.1.7
  - @atproto/lexicon@0.7.4
  - @atproto/crypto@0.5.3
  - @atproto/bsync@0.0.33
  - @atproto/ozone@0.2.10
  - @atproto/sync@0.3.7
  - @atproto/api@0.20.24
  - @atproto/pds@0.5.13

## 0.5.23

### Patch Changes

- Updated dependencies [[`8ffe18b`](https://github.com/bluesky-social/atproto/commit/8ffe18ba1ed6923651d68c91b86823881c04e21b), [`6125ccb`](https://github.com/bluesky-social/atproto/commit/6125ccb6f7704717ebec95e0ae078694567e021b)]:
  - @atproto/bsky@0.0.251
  - @atproto/lex@0.1.6
  - @atproto/xrpc-server@0.11.5
  - @atproto/pds@0.5.12
  - @atproto/sync@0.3.6
  - @atproto/ozone@0.2.9

## 0.5.22

### Patch Changes

- [#4179](https://github.com/bluesky-social/atproto/pull/4179) [`85c25ef`](https://github.com/bluesky-social/atproto/commit/85c25efde14c1d0383f32bba21b21bdad2ae2619) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Subscribe to the real bsync service in dev-env instead of using a mock, with a `BsyncSubscription` on the bsky dataplane that consumes the mute, notif, and operation streams. Supports immediate shutdown (aborting in-flight long-polls) and cursor-based draining so tests stay fast.

- Updated dependencies [[`f2a0efe`](https://github.com/bluesky-social/atproto/commit/f2a0efe11140c8bebe488ac1f737e242d7f23f0b), [`7f88ef3`](https://github.com/bluesky-social/atproto/commit/7f88ef3a37b81a35cdb727c1daee00dfe89db6ca), [`45278fd`](https://github.com/bluesky-social/atproto/commit/45278fd367ee50654ac5d09bd6da1451c8b0cd98), [`f2a0efe`](https://github.com/bluesky-social/atproto/commit/f2a0efe11140c8bebe488ac1f737e242d7f23f0b), [`85c25ef`](https://github.com/bluesky-social/atproto/commit/85c25efde14c1d0383f32bba21b21bdad2ae2619)]:
  - @atproto/xrpc-server@0.11.4
  - @atproto/bsky@0.0.250
  - @atproto/api@0.20.23
  - @atproto/bsync@0.0.32
  - @atproto/ozone@0.2.8
  - @atproto/pds@0.5.11
  - @atproto/sync@0.3.5

## 0.5.21

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.5.10

## 0.5.20

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7), [`f2cf8f7`](https://github.com/bluesky-social/atproto/commit/f2cf8f7fc5f3a10847f2e6d785e5fa2244ee8cfb)]:
  - @atproto/api@0.20.22
  - @atproto/bsky@0.0.249
  - @atproto/bsync@0.0.31
  - @atproto/common-web@0.5.2
  - @atproto/crypto@0.5.2
  - @atproto/identity@0.5.2
  - @atproto/lex@0.1.5
  - @atproto/lexicon@0.7.3
  - @atproto/ozone@0.2.7
  - @atproto/pds@0.5.9
  - @atproto/sync@0.3.4
  - @atproto/syntax@0.6.3
  - @atproto/xrpc-server@0.11.3

## 0.5.19

### Patch Changes

- Updated dependencies [[`e4e6e84`](https://github.com/bluesky-social/atproto/commit/e4e6e84b486234686dd995f516a95098e4785a90), [`cf429ac`](https://github.com/bluesky-social/atproto/commit/cf429ac0ee3a76244304aad344d38e88bc643887), [`2e8ab4b`](https://github.com/bluesky-social/atproto/commit/2e8ab4bb08bd754f1f3f20722e028294a2169d6b)]:
  - @atproto/bsky@0.0.248
  - @atproto/api@0.20.21
  - @atproto/pds@0.5.8

## 0.5.18

### Patch Changes

- [#5139](https://github.com/bluesky-social/atproto/pull/5139) [`fcd5797`](https://github.com/bluesky-social/atproto/commit/fcd57974d361d91695f80daf1ad38fd1ab6eacad) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add return type of `SeedClient.createAccount()` method

- Updated dependencies [[`ec8c90c`](https://github.com/bluesky-social/atproto/commit/ec8c90c88963155f471fd25ad266ab29f91f27fc)]:
  - @atproto/api@0.20.20

## 0.5.17

### Patch Changes

- [#5131](https://github.com/bluesky-social/atproto/pull/5131) [`84dd93c`](https://github.com/bluesky-social/atproto/commit/84dd93c14b14390bd3838954f8a0bfe231aab3c1) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Type handle as `HandleString` and did as `DidString` in seed user data

- Updated dependencies [[`84dd93c`](https://github.com/bluesky-social/atproto/commit/84dd93c14b14390bd3838954f8a0bfe231aab3c1), [`84dd93c`](https://github.com/bluesky-social/atproto/commit/84dd93c14b14390bd3838954f8a0bfe231aab3c1)]:
  - @atproto/bsky@0.0.247
  - @atproto/pds@0.5.8

## 0.5.16

### Patch Changes

- Updated dependencies [[`a67858d`](https://github.com/bluesky-social/atproto/commit/a67858df5e4c0ca213e345c14b0283b2e930c68c)]:
  - @atproto/bsky@0.0.246
  - @atproto/api@0.20.19
  - @atproto/pds@0.5.7

## 0.5.15

### Patch Changes

- Updated dependencies [[`ef3adfa`](https://github.com/bluesky-social/atproto/commit/ef3adfaa0731a57780ccf6f1f81183c1938e1af4), [`5206b3a`](https://github.com/bluesky-social/atproto/commit/5206b3aae30b1efe39cff8cccbabb5932cd49a3d)]:
  - @atproto/api@0.20.18
  - @atproto/bsky@0.0.245
  - @atproto/pds@0.5.7

## 0.5.14

### Patch Changes

- [#5116](https://github.com/bluesky-social/atproto/pull/5116) [`39f5c01`](https://github.com/bluesky-social/atproto/commit/39f5c018791ae70391fc86f44be283075dfa206b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update undici dependency to v8.5.0

- [#5117](https://github.com/bluesky-social/atproto/pull/5117) [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Don't await for firehose events to be processed in `processAll()` when firehose subscription is stopped

- [#5117](https://github.com/bluesky-social/atproto/pull/5117) [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make tests less flaky in CI

- [#5117](https://github.com/bluesky-social/atproto/pull/5117) [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use http-terminator to close http server

- Updated dependencies [[`3002e9f`](https://github.com/bluesky-social/atproto/commit/3002e9f195df9715395cb72cd3e613f6e5239679), [`39f5c01`](https://github.com/bluesky-social/atproto/commit/39f5c018791ae70391fc86f44be283075dfa206b), [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b), [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b), [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b), [`7011bdb`](https://github.com/bluesky-social/atproto/commit/7011bdb1905cb81b10a3ca6ddbc0a6afffc23a70), [`cab3ac3`](https://github.com/bluesky-social/atproto/commit/cab3ac321bf939a4c8ba29aed3f632d8a91790bf), [`8a4c88b`](https://github.com/bluesky-social/atproto/commit/8a4c88b0f63fb2d82b1391d64c54e0c760fac48b)]:
  - @atproto/bsky@0.0.244
  - @atproto/ozone@0.2.6
  - @atproto/pds@0.5.7
  - @atproto/sync@0.3.3
  - @atproto/api@0.20.17
  - @atproto/bsync@0.0.30

## 0.5.13

### Patch Changes

- Updated dependencies [[`9acd39b`](https://github.com/bluesky-social/atproto/commit/9acd39b22ead6c0c56428297de425bd2b9a3c61f), [`9acd39b`](https://github.com/bluesky-social/atproto/commit/9acd39b22ead6c0c56428297de425bd2b9a3c61f), [`20665c1`](https://github.com/bluesky-social/atproto/commit/20665c18322effe648f73d70fc1a8dcc7e312992), [`45ddeba`](https://github.com/bluesky-social/atproto/commit/45ddebac1a519ab64e0606eb17bd455f5d9ac411), [`9acd39b`](https://github.com/bluesky-social/atproto/commit/9acd39b22ead6c0c56428297de425bd2b9a3c61f)]:
  - @atproto/pds@0.5.6
  - @atproto/bsky@0.0.243
  - @atproto/bsync@0.0.29
  - @atproto/ozone@0.2.5

## 0.5.12

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto/xrpc-server@0.11.2
  - @atproto/common-web@0.5.1
  - @atproto/identity@0.5.1
  - @atproto/lex@0.1.4
  - @atproto/lexicon@0.7.2
  - @atproto/crypto@0.5.1
  - @atproto/syntax@0.6.2
  - @atproto/bsync@0.0.28
  - @atproto/ozone@0.2.4
  - @atproto/bsky@0.0.242
  - @atproto/sync@0.3.2
  - @atproto/api@0.20.16
  - @atproto/pds@0.5.5

## 0.5.11

### Patch Changes

- [#5089](https://github.com/bluesky-social/atproto/pull/5089) [`85b4eb8`](https://github.com/bluesky-social/atproto/commit/85b4eb84aefaa293e93dcbf976b7b60cb47747fe) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Temporarily ignore error when creating mock post replies

- Updated dependencies [[`7b8a240`](https://github.com/bluesky-social/atproto/commit/7b8a240bcfd91df3465d374d86259477490a0ff4), [`3247279`](https://github.com/bluesky-social/atproto/commit/324727933699bee63a1db3b1fba040e067511ad4)]:
  - @atproto/pds@0.5.4

## 0.5.10

### Patch Changes

- Updated dependencies [[`c4bcb12`](https://github.com/bluesky-social/atproto/commit/c4bcb12a21bebb9e83f5c98c7ccdb16b5344ee9e), [`b9ef557`](https://github.com/bluesky-social/atproto/commit/b9ef5576beeb949bbac776dcbe4e4c2c7af60e74)]:
  - @atproto/api@0.20.13
  - @atproto/bsky@0.0.241
  - @atproto/pds@0.5.2

## 0.5.9

### Patch Changes

- [#5048](https://github.com/bluesky-social/atproto/pull/5048) [`5140be2`](https://github.com/bluesky-social/atproto/commit/5140be267b649288502cd7ace8f07bce4b098bc0) Thanks [@blackmichael](https://github.com/blackmichael)! - Add support for gallery image embeds to data-plane and dev-env

- Updated dependencies [[`67a0ee8`](https://github.com/bluesky-social/atproto/commit/67a0ee88de1227c9b663b04148993d93083a051a), [`24c7311`](https://github.com/bluesky-social/atproto/commit/24c7311427b8ccd5d8529a70ed93b4d77f38a516), [`1f89abb`](https://github.com/bluesky-social/atproto/commit/1f89abb908ce1214638f91c19ef957553b7ebc03), [`5140be2`](https://github.com/bluesky-social/atproto/commit/5140be267b649288502cd7ace8f07bce4b098bc0)]:
  - @atproto/ozone@0.2.3
  - @atproto/api@0.20.12
  - @atproto/bsky@0.0.240
  - @atproto/pds@0.5.2

## 0.5.8

### Patch Changes

- Updated dependencies [[`0d62d5b`](https://github.com/bluesky-social/atproto/commit/0d62d5b4c6086189793d3a1e0c51ecd764df6a83), [`77a3861`](https://github.com/bluesky-social/atproto/commit/77a3861561691ea51a94f96de86069c7875772da), [`16c8a94`](https://github.com/bluesky-social/atproto/commit/16c8a948b71d473568917f33f4d43dbd85b2a599), [`4280e58`](https://github.com/bluesky-social/atproto/commit/4280e585b63b1e53704fee8c68a8347224f74253)]:
  - @atproto/bsky@0.0.239
  - @atproto/api@0.20.10
  - @atproto/pds@0.5.2

## 0.5.7

### Patch Changes

- Updated dependencies [[`7b8ca6e`](https://github.com/bluesky-social/atproto/commit/7b8ca6e0aace79cca38e880429317fde8268ba50), [`41a561e`](https://github.com/bluesky-social/atproto/commit/41a561e80a6c906e9a6ec8e29f8ea970ce9fe2e9), [`6c63f7d`](https://github.com/bluesky-social/atproto/commit/6c63f7dca6d37c22a8dd5d579ad6a72e532fc372)]:
  - @atproto/bsky@0.0.238
  - @atproto/pds@0.5.2
  - @atproto/api@0.20.9

## 0.5.6

### Patch Changes

- Updated dependencies [[`df57268`](https://github.com/bluesky-social/atproto/commit/df572689465f9836223cc79ad6e106be96e20eda)]:
  - @atproto/bsky@0.0.237
  - @atproto/pds@0.5.1

## 0.5.5

### Patch Changes

- [#4941](https://github.com/bluesky-social/atproto/pull/4941) [`682e325`](https://github.com/bluesky-social/atproto/commit/682e325b2bce62216d034a8f5b9429f485b9360d) Thanks [@gcwill70](https://github.com/gcwill70)! - Allow conversations to be reported in ozone

  This change extends ozone's moderation system to handle conversation reporting alongside existing reporting subject types.

- Updated dependencies [[`8a9e757`](https://github.com/bluesky-social/atproto/commit/8a9e7578eb0f6afcb460061550e435ea9ed125ff), [`682e325`](https://github.com/bluesky-social/atproto/commit/682e325b2bce62216d034a8f5b9429f485b9360d), [`cf6a8a5`](https://github.com/bluesky-social/atproto/commit/cf6a8a50a990d8759d076778f0f90800005b48c0), [`0ac21bb`](https://github.com/bluesky-social/atproto/commit/0ac21bbf6db0bcb745adecf064eded1452be02de), [`47c71fc`](https://github.com/bluesky-social/atproto/commit/47c71fcc157258c2f5dbe43ba2b27a5af7856341), [`3cb2a41`](https://github.com/bluesky-social/atproto/commit/3cb2a41157a2bd7783f3fc1a06c4c811d9c541e6), [`3affdd5`](https://github.com/bluesky-social/atproto/commit/3affdd5eeee30b09cbb7a92e8296a6cda55022a3)]:
  - @atproto/api@0.20.7
  - @atproto/ozone@0.2.0
  - @atproto/bsky@0.0.236
  - @atproto/pds@0.5.1

## 0.5.4

### Patch Changes

- Updated dependencies [[`126ac1e`](https://github.com/bluesky-social/atproto/commit/126ac1ead8c44065e3fa7c02efba7bd20551ee99), [`92ed125`](https://github.com/bluesky-social/atproto/commit/92ed125c27178bec1cb737ec15307334170768b7), [`622d365`](https://github.com/bluesky-social/atproto/commit/622d365aeb240133f40763a3b1c43981112837fc), [`60721e6`](https://github.com/bluesky-social/atproto/commit/60721e69c8db193eb817c4238ac447505ac855bc), [`d5ca2b8`](https://github.com/bluesky-social/atproto/commit/d5ca2b850463097710a69439f06a5fb14c2d4194), [`60721e6`](https://github.com/bluesky-social/atproto/commit/60721e69c8db193eb817c4238ac447505ac855bc), [`622d365`](https://github.com/bluesky-social/atproto/commit/622d365aeb240133f40763a3b1c43981112837fc), [`1a74fa5`](https://github.com/bluesky-social/atproto/commit/1a74fa559778392683f803e1bed71cd25e672114)]:
  - @atproto/api@0.20.6
  - @atproto/bsky@0.0.235
  - @atproto/pds@0.5.1
  - @atproto/lex@0.1.3

## 0.5.3

### Patch Changes

- Updated dependencies [[`4984994`](https://github.com/bluesky-social/atproto/commit/4984994f7d3f0773b03c61dccd68286e42e0c6af), [`9378a82`](https://github.com/bluesky-social/atproto/commit/9378a82740529a7004e280fe71e91c611acc3905), [`753ac51`](https://github.com/bluesky-social/atproto/commit/753ac51fde9d1feea8128745c049584a995855f7), [`64f5148`](https://github.com/bluesky-social/atproto/commit/64f5148ad8dcd669f77a9e022bd2622b2e594e0d)]:
  - @atproto/api@0.20.5
  - @atproto/bsky@0.0.234
  - @atproto/pds@0.5.0
  - @atproto/ozone@0.1.176

## 0.5.2

### Patch Changes

- Updated dependencies [[`5bdb4ad`](https://github.com/bluesky-social/atproto/commit/5bdb4addd6a3798bf6c8c391c74044b3e251008a), [`57ecbda`](https://github.com/bluesky-social/atproto/commit/57ecbdac3eb14fdbc853456371e84a5098e91c4b), [`314df62`](https://github.com/bluesky-social/atproto/commit/314df62537bb519231aa375dd3a38360afc79ce0), [`604e16d`](https://github.com/bluesky-social/atproto/commit/604e16dda2972f0e17cedefc49dafd4ecbfda8f9), [`1259646`](https://github.com/bluesky-social/atproto/commit/125964673962a86282a05bf22f410fad8ad06b41), [`1259646`](https://github.com/bluesky-social/atproto/commit/125964673962a86282a05bf22f410fad8ad06b41)]:
  - @atproto/lex@0.1.2
  - @atproto/xrpc-server@0.11.1
  - @atproto/api@0.20.3
  - @atproto/bsky@0.0.233
  - @atproto/pds@0.4.225

## 0.5.1

### Patch Changes

- Updated dependencies [[`37c6fe6`](https://github.com/bluesky-social/atproto/commit/37c6fe6caeaf1b6ca598d6147e74c954c5a24854), [`4801600`](https://github.com/bluesky-social/atproto/commit/48016005155c9cecabf3fa9d5e9b3555e84e2dca), [`571582e`](https://github.com/bluesky-social/atproto/commit/571582ea9b1aea56938b8f24daaf49e197a987ef), [`e6c6343`](https://github.com/bluesky-social/atproto/commit/e6c6343bd3727455bd0da12300bb4929a944e4f1), [`8eb0662`](https://github.com/bluesky-social/atproto/commit/8eb0662ac38a915c7a0c669e739fc8afc3ed7e7b), [`25e0233`](https://github.com/bluesky-social/atproto/commit/25e02339a383740e762c9a9633a701d2fb0cab86), [`53b1e07`](https://github.com/bluesky-social/atproto/commit/53b1e0731ee0d13c350dd96cbcab88447eaad441)]:
  - @atproto/api@0.20.1
  - @atproto/sync@0.3.1
  - @atproto/bsync@0.0.27
  - @atproto/bsky@0.0.232
  - @atproto/pds@0.4.225
  - @atproto/ozone@0.1.176
  - @atproto/lex@0.1.1

## 0.5.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto/bsky@0.0.231
  - @atproto/bsync@0.0.26
  - @atproto/ozone@0.1.175
  - @atproto/pds@0.4.224
  - @atproto/api@0.20.0
  - @atproto/common-web@0.5.0
  - @atproto/crypto@0.5.0
  - @atproto/identity@0.5.0
  - @atproto/lex@0.1.0
  - @atproto/lexicon@0.7.0
  - @atproto/sync@0.3.0
  - @atproto/syntax@0.6.0
  - @atproto/xrpc-server@0.11.0

## 0.4.9

### Patch Changes

- Updated dependencies [[`cb13878`](https://github.com/bluesky-social/atproto/commit/cb1387899f0b296759ebdf5b8985b6b573091a9a), [`ea4184b`](https://github.com/bluesky-social/atproto/commit/ea4184b9beb9821d806a9540223dab55c2628184), [`04d727c`](https://github.com/bluesky-social/atproto/commit/04d727c69a2683ea15eff70d9d0bb6aa25452778), [`38bc2fa`](https://github.com/bluesky-social/atproto/commit/38bc2faa142d42f95c5b89b5a10bf8ed607fe39f)]:
  - @atproto/api@0.19.19
  - @atproto/pds@0.4.223
  - @atproto/lex@0.0.27
  - @atproto/xrpc-server@0.10.22
  - @atproto/bsky@0.0.230
  - @atproto/sync@0.2.4

## 0.4.8

### Patch Changes

- Updated dependencies [[`8ffae17`](https://github.com/bluesky-social/atproto/commit/8ffae17323df37f2be1dd7286bb9443fa1aa5b42), [`733d557`](https://github.com/bluesky-social/atproto/commit/733d557d8314265d2c9bdee8d77ba49941dc5d81), [`4502df1`](https://github.com/bluesky-social/atproto/commit/4502df140600fc74ef5b69db84ff4529797f3ca3)]:
  - @atproto/api@0.19.17
  - @atproto/bsky@0.0.229
  - @atproto/pds@0.4.222
  - @atproto/lex@0.0.26
  - @atproto/xrpc-server@0.10.21
  - @atproto/sync@0.2.3

## 0.4.7

### Patch Changes

- [#4661](https://github.com/bluesky-social/atproto/pull/4661) [`d05b76c`](https://github.com/bluesky-social/atproto/commit/d05b76cdb59e5bf0af739d1dcbe54df5e7faa7b3) Thanks [@foysalit](https://github.com/foysalit)! - Introduce report based moderation flow in ozone

- Updated dependencies [[`d05b76c`](https://github.com/bluesky-social/atproto/commit/d05b76cdb59e5bf0af739d1dcbe54df5e7faa7b3)]:
  - @atproto/ozone@0.1.174
  - @atproto/api@0.19.16

## 0.4.6

### Patch Changes

- Updated dependencies [[`5f37211`](https://github.com/bluesky-social/atproto/commit/5f37211cf550b31a693cb174f1fe1d0cfee78294), [`65a4b31`](https://github.com/bluesky-social/atproto/commit/65a4b31e67c786c06ce7d48d46b7c6c9d55fcec1)]:
  - @atproto/bsky@0.0.228
  - @atproto/ozone@0.1.173
  - @atproto/api@0.19.14
  - @atproto/pds@0.4.221

## 0.4.5

### Patch Changes

- Updated dependencies [[`3cb1569`](https://github.com/bluesky-social/atproto/commit/3cb156907a15f3f22a1be734f82b3b0c855b4da0), [`750cfe9`](https://github.com/bluesky-social/atproto/commit/750cfe9020a11c5de1ce6b2e3647d52939a3e284), [`dacb0e8`](https://github.com/bluesky-social/atproto/commit/dacb0e80053e00821408e64e91994fe7d1565f45)]:
  - @atproto/api@0.19.10
  - @atproto/ozone@0.1.172
  - @atproto/bsky@0.0.227
  - @atproto/pds@0.4.220

## 0.4.4

### Patch Changes

- Updated dependencies [[`b704c52`](https://github.com/bluesky-social/atproto/commit/b704c523270e82075e2ed4f38ee54d84a9baed88), [`26d793a`](https://github.com/bluesky-social/atproto/commit/26d793af95a6fb3a50f9b2a97187d8ac4fecf676), [`26d793a`](https://github.com/bluesky-social/atproto/commit/26d793af95a6fb3a50f9b2a97187d8ac4fecf676), [`7c61f19`](https://github.com/bluesky-social/atproto/commit/7c61f196c374a8a0d54c055722c501467ffaca4f), [`26d793a`](https://github.com/bluesky-social/atproto/commit/26d793af95a6fb3a50f9b2a97187d8ac4fecf676), [`55d06de`](https://github.com/bluesky-social/atproto/commit/55d06de80a1506908a04ed5c0834986cb5783797), [`61e75af`](https://github.com/bluesky-social/atproto/commit/61e75af39e63217d915850b2f8ac8db5f92eed0b), [`26d793a`](https://github.com/bluesky-social/atproto/commit/26d793af95a6fb3a50f9b2a97187d8ac4fecf676)]:
  - @atproto/bsky@0.0.226
  - @atproto/syntax@0.5.4
  - @atproto/pds@0.4.219
  - @atproto/lex@0.0.25
  - @atproto/xrpc-server@0.10.20
  - @atproto/common-web@0.4.21
  - @atproto/sync@0.2.2

## 0.4.3

### Patch Changes

- Updated dependencies [[`aa1763d`](https://github.com/bluesky-social/atproto/commit/aa1763df0f1bb46014ba6a416646a08c61d97950), [`7000746`](https://github.com/bluesky-social/atproto/commit/700074694157718e33c974b666f4563f9647a50c), [`f6f100c`](https://github.com/bluesky-social/atproto/commit/f6f100c33700a7ff58a1458109cc7420131feed0), [`c62651d`](https://github.com/bluesky-social/atproto/commit/c62651dd69f1e18bd854b66e499b91fee9eaa856), [`d8801e2`](https://github.com/bluesky-social/atproto/commit/d8801e2a17fe7062b7aa674475b384ead7518a17), [`aa1763d`](https://github.com/bluesky-social/atproto/commit/aa1763df0f1bb46014ba6a416646a08c61d97950)]:
  - @atproto/ozone@0.1.170
  - @atproto/bsky@0.0.225
  - @atproto/api@0.19.7
  - @atproto/pds@0.4.218
  - @atproto/lex@0.0.24
  - @atproto/common-web@0.4.20
  - @atproto/xrpc-server@0.10.19
  - @atproto/sync@0.2.1

## 0.4.2

### Patch Changes

- Updated dependencies [[`42232c7`](https://github.com/bluesky-social/atproto/commit/42232c7f3622f1d4a4ebe78eb1321817a8df1c96)]:
  - @atproto/bsky@0.0.224
  - @atproto/pds@0.4.217

## 0.4.1

### Patch Changes

- Updated dependencies [[`2a5e2c2`](https://github.com/bluesky-social/atproto/commit/2a5e2c267f130df8eed87c9bdcb26e97841abc13), [`3711454`](https://github.com/bluesky-social/atproto/commit/371145432178b6c8c411f1289c266314cc7ec592), [`34f9ae1`](https://github.com/bluesky-social/atproto/commit/34f9ae1f6824bdd7f66c94c57e41cec757e267df)]:
  - @atproto/ozone@0.1.169
  - @atproto/bsky@0.0.223
  - @atproto/api@0.19.6
  - @atproto/syntax@0.5.3
  - @atproto/pds@0.4.217

## 0.4.0

### Minor Changes

- [#4408](https://github.com/bluesky-social/atproto/pull/4408) [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rename `getClient` to `getAgent` in various ServiceTest classes

### Patch Changes

- Updated dependencies [[`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`36e3019`](https://github.com/bluesky-social/atproto/commit/36e3019711713a0ecd2a73ab1b60f098dfbf3971), [`6116d56`](https://github.com/bluesky-social/atproto/commit/6116d56d3663a8820717accce4e535dfebd87a0b), [`0dbea15`](https://github.com/bluesky-social/atproto/commit/0dbea15da48a6ca913cc3a3a2d8c0ffe64d7c69a), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`1479c87`](https://github.com/bluesky-social/atproto/commit/1479c87c6bf352694fdf298083e4f95287700c8e), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`4f11fc3`](https://github.com/bluesky-social/atproto/commit/4f11fc341a770e907b0e84ec267aafafeec5ff88), [`db795be`](https://github.com/bluesky-social/atproto/commit/db795be786ba613aa9d244cdf27a557797c7669c), [`527f5d4`](https://github.com/bluesky-social/atproto/commit/527f5d4c5d0c9264c2ff6f23ad06a41163fc6809), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`1479c87`](https://github.com/bluesky-social/atproto/commit/1479c87c6bf352694fdf298083e4f95287700c8e), [`b86dbfc`](https://github.com/bluesky-social/atproto/commit/b86dbfcbe32b80984f7049fcc3ddc3086b6feb2a), [`960a02b`](https://github.com/bluesky-social/atproto/commit/960a02b8d57a0aac04f4405e07f4fd8b725b7711), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`1479c87`](https://github.com/bluesky-social/atproto/commit/1479c87c6bf352694fdf298083e4f95287700c8e), [`37b2f49`](https://github.com/bluesky-social/atproto/commit/37b2f492bb5c8c20b98e241d4a2e6e47052a9dab), [`ac6bd18`](https://github.com/bluesky-social/atproto/commit/ac6bd18f1dc3397dd29008eff2a1e40702a4e138), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`ae22362`](https://github.com/bluesky-social/atproto/commit/ae22362c595b94f3f491d344c0a3346403395eb2), [`d0c136c`](https://github.com/bluesky-social/atproto/commit/d0c136cba2ec8fa97017849b1023d5af5d2cc60c), [`527f5d4`](https://github.com/bluesky-social/atproto/commit/527f5d4c5d0c9264c2ff6f23ad06a41163fc6809), [`4f11fc3`](https://github.com/bluesky-social/atproto/commit/4f11fc341a770e907b0e84ec267aafafeec5ff88), [`3aa18f8`](https://github.com/bluesky-social/atproto/commit/3aa18f84ef80a170b572076feeb649906ffcb06c)]:
  - @atproto/pds@0.4.217
  - @atproto/syntax@0.5.2
  - @atproto/api@0.19.5
  - @atproto/sync@0.2.0
  - @atproto/bsky@0.0.222
  - @atproto/ozone@0.1.168
  - @atproto/xrpc-server@0.10.18
  - @atproto/lex@0.0.23

## 0.3.215

### Patch Changes

- Updated dependencies [[`3b41b81`](https://github.com/bluesky-social/atproto/commit/3b41b81e27e0aba55406642c07da01c290281647), [`4ecde48`](https://github.com/bluesky-social/atproto/commit/4ecde4879ffd769fe2c7a0f1d4e3275c776114f4)]:
  - @atproto/bsky@0.0.221
  - @atproto/xrpc-server@0.10.17
  - @atproto/common-web@0.4.19
  - @atproto/pds@0.4.216

## 0.3.214

### Patch Changes

- [#4763](https://github.com/bluesky-social/atproto/pull/4763) [`c89225f`](https://github.com/bluesky-social/atproto/commit/c89225f9724f281308e59b8f32fbe4e420fb4f8c) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Create chat declarations for dev-env

- Updated dependencies [[`383e157`](https://github.com/bluesky-social/atproto/commit/383e157021564a6fb51baac584dd3e4f988f1d33), [`efb2b58`](https://github.com/bluesky-social/atproto/commit/efb2b58fb27a242d5308bf15916ee222daa2019b), [`7ed5704`](https://github.com/bluesky-social/atproto/commit/7ed57043c12aedb0faf6b7dc947adfcfff570b6d), [`eaee3d4`](https://github.com/bluesky-social/atproto/commit/eaee3d430554436964d45f38bbeb1132ae9b8862), [`9f9f71a`](https://github.com/bluesky-social/atproto/commit/9f9f71a6a3e58ccbd5e6d3ee079b570096cb11fa), [`67eb0c1`](https://github.com/bluesky-social/atproto/commit/67eb0c19ac415e762e221b2ccda9f0bcf7b3dd6f), [`ff42a3a`](https://github.com/bluesky-social/atproto/commit/ff42a3afc3a0d4146a6618a910fa612c7e878ea7), [`bc69b03`](https://github.com/bluesky-social/atproto/commit/bc69b03f53da3ec52bc3eed0738308f320386e75), [`139b294`](https://github.com/bluesky-social/atproto/commit/139b2941d640bafa1e7d3a56e0608dc42bb0006c)]:
  - @atproto/bsky@0.0.220
  - @atproto/pds@0.4.215
  - @atproto/bsync@0.0.25
  - @atproto/ozone@0.1.167
  - @atproto/api@0.19.4
  - @atproto/syntax@0.5.1
  - @atproto/xrpc-server@0.10.16

## 0.3.213

### Patch Changes

- Updated dependencies [[`6634140`](https://github.com/bluesky-social/atproto/commit/66341400d49d1210619b000a040852d87085c32c), [`0e5df95`](https://github.com/bluesky-social/atproto/commit/0e5df95e3a8d81931524848d301cd43d1f12fb78)]:
  - @atproto/ozone@0.1.166
  - @atproto/bsky@0.0.219
  - @atproto/api@0.19.2
  - @atproto/pds@0.4.214

## 0.3.212

### Patch Changes

- Updated dependencies [[`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`d5f4224`](https://github.com/bluesky-social/atproto/commit/d5f4224f73894a62d23d2375950cdadce6f130f4), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`138f0a0`](https://github.com/bluesky-social/atproto/commit/138f0a0b374c0d78372d5095237061d46db75a32), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`e8969b6`](https://github.com/bluesky-social/atproto/commit/e8969b6b3d3fed8912be53fd72b4d5288ca34766), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd), [`52834ab`](https://github.com/bluesky-social/atproto/commit/52834aba182da8df3611fd9dff924e6c6a3973a7), [`137065b`](https://github.com/bluesky-social/atproto/commit/137065b333b8c9b97e6b3b2ac6147c7509a1ae42), [`f7c2610`](https://github.com/bluesky-social/atproto/commit/f7c26103a6d4e24e5bedbb6fd908be140420e0dd)]:
  - @atproto/syntax@0.5.0
  - @atproto/pds@0.4.213
  - @atproto/common-web@0.4.18
  - @atproto/sync@0.1.40
  - @atproto/xrpc-server@0.10.15
  - @atproto/ozone@0.1.165
  - @atproto/bsky@0.0.218
  - @atproto/api@0.19.1
  - @atproto/bsync@0.0.24
  - @atproto/lexicon@0.6.2

## 0.3.211

### Patch Changes

- Updated dependencies [[`450f085`](https://github.com/bluesky-social/atproto/commit/450f0856630fa08c20dc60fef8b5d2a07b9a2552)]:
  - @atproto/api@0.19.0
  - @atproto/bsky@0.0.217
  - @atproto/ozone@0.1.164
  - @atproto/pds@0.4.212

## 0.3.210

### Patch Changes

- Updated dependencies [[`978a99e`](https://github.com/bluesky-social/atproto/commit/978a99efad8393247449bebd88af1ac5b602842e)]:
  - @atproto/bsky@0.0.216
  - @atproto/pds@0.4.209

## 0.3.209

### Patch Changes

- Updated dependencies [[`60f84eb`](https://github.com/bluesky-social/atproto/commit/60f84ebe47016828add07b143c403e331c58ee78), [`50dfbec`](https://github.com/bluesky-social/atproto/commit/50dfbec512682d35e8108b952e8f0533da71beef), [`8711f6e`](https://github.com/bluesky-social/atproto/commit/8711f6e1b870d27080a4cb7e56e58bf538ab5778), [`f8c84eb`](https://github.com/bluesky-social/atproto/commit/f8c84ebd3db960234cbd72dae6d1ab57d9361317), [`f8c84eb`](https://github.com/bluesky-social/atproto/commit/f8c84ebd3db960234cbd72dae6d1ab57d9361317)]:
  - @atproto/api@0.18.21
  - @atproto/pds@0.4.209
  - @atproto/bsky@0.0.215

## 0.3.208

### Patch Changes

- Updated dependencies [[`4f5c400`](https://github.com/bluesky-social/atproto/commit/4f5c4001271bbf38b30506efd30ebdabb969878f)]:
  - @atproto/bsky@0.0.214
  - @atproto/api@0.18.20
  - @atproto/pds@0.4.207

## 0.3.207

### Patch Changes

- Updated dependencies [[`25cea46`](https://github.com/bluesky-social/atproto/commit/25cea46aaa3d84521d1e977b67d3ac3581304ba1)]:
  - @atproto/bsky@0.0.213
  - @atproto/api@0.18.19
  - @atproto/pds@0.4.207
  - @atproto/common-web@0.4.15
  - @atproto/xrpc-server@0.10.11

## 0.3.206

### Patch Changes

- Updated dependencies [[`2830dae`](https://github.com/bluesky-social/atproto/commit/2830daeaa6f580fbf777a0f832d64a6579616dc7), [`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e), [`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e), [`d54d707`](https://github.com/bluesky-social/atproto/commit/d54d7077eb32041e1f61c312efa1dd0d768c774e)]:
  - @atproto/ozone@0.1.162
  - @atproto/bsky@0.0.212
  - @atproto/api@0.18.18
  - @atproto/pds@0.4.206
  - @atproto/common-web@0.4.14

## 0.3.205

### Patch Changes

- Updated dependencies [[`cbd5837`](https://github.com/bluesky-social/atproto/commit/cbd5837f015e6b5e098a60098faea82e7f9419f3), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`d8e5363`](https://github.com/bluesky-social/atproto/commit/d8e53636c84da6dd3dd69e1d260f4fa617f3883c), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`9bdd358`](https://github.com/bluesky-social/atproto/commit/9bdd35881aa7efce6595ef708ba13d99c473d114), [`e6e43f3`](https://github.com/bluesky-social/atproto/commit/e6e43f3ad3594e7cb24e2f3effe5ef4b1696c8ff), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`ce356cd`](https://github.com/bluesky-social/atproto/commit/ce356cde55c9ff46758d0a6f39397d6710509b40), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`3fbec80`](https://github.com/bluesky-social/atproto/commit/3fbec803ed188cef9baa998ac3e66ccb8c0f1e5c), [`99963d0`](https://github.com/bluesky-social/atproto/commit/99963d002a9e030e79aed5fba700e0a68f31e101), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b), [`7310b97`](https://github.com/bluesky-social/atproto/commit/7310b9704de678a3b389a741784d58bb7f79b10b)]:
  - @atproto/api@0.18.17
  - @atproto/bsky@0.0.211
  - @atproto/syntax@0.4.3
  - @atproto/common-web@0.4.13
  - @atproto/lexicon@0.6.1
  - @atproto/pds@0.4.205
  - @atproto/xrpc-server@0.10.10

## 0.3.204

### Patch Changes

- Updated dependencies [[`6752056`](https://github.com/bluesky-social/atproto/commit/6752056f4666f1f85149d1c6821aed1ad8d88442)]:
  - @atproto/bsky@0.0.210
  - @atproto/pds@0.4.203

## 0.3.203

### Patch Changes

- Updated dependencies [[`d2ed731`](https://github.com/bluesky-social/atproto/commit/d2ed7311a20b8c990003628c932e3e5aa6569086)]:
  - @atproto/bsky@0.0.209
  - @atproto/api@0.18.13
  - @atproto/pds@0.4.203

## 0.3.202

### Patch Changes

- Updated dependencies [[`b329266`](https://github.com/bluesky-social/atproto/commit/b329266853b4867fbbcafc8845e479c888f8ac36)]:
  - @atproto/bsky@0.0.208
  - @atproto/common-web@0.4.11
  - @atproto/pds@0.4.203
  - @atproto/xrpc-server@0.10.8

## 0.3.201

### Patch Changes

- Updated dependencies [[`7750b91`](https://github.com/bluesky-social/atproto/commit/7750b91500eef6965a17bc8ec0b3ddfd6327485a)]:
  - @atproto/bsky@0.0.207
  - @atproto/api@0.18.12
  - @atproto/pds@0.4.202

## 0.3.200

### Patch Changes

- Updated dependencies [[`7ef8935`](https://github.com/bluesky-social/atproto/commit/7ef893563b25252ecf246e0d75e17855a7284e53)]:
  - @atproto/bsky@0.0.206
  - @atproto/api@0.18.11
  - @atproto/pds@0.4.202

## 0.3.199

### Patch Changes

- Updated dependencies [[`63f97ae`](https://github.com/bluesky-social/atproto/commit/63f97ae9c1f57def2d489ab8ce7f83a84a7d1ba1)]:
  - @atproto/api@0.18.10
  - @atproto/bsky@0.0.205
  - @atproto/pds@0.4.202

## 0.3.198

### Patch Changes

- Updated dependencies [[`10cf1c1`](https://github.com/bluesky-social/atproto/commit/10cf1c10188596724b0c38a5af507d95a382a164), [`ce497e8`](https://github.com/bluesky-social/atproto/commit/ce497e85437c7ced3147691fb877e1f76f6ff472), [`10cf1c1`](https://github.com/bluesky-social/atproto/commit/10cf1c10188596724b0c38a5af507d95a382a164), [`10cf1c1`](https://github.com/bluesky-social/atproto/commit/10cf1c10188596724b0c38a5af507d95a382a164)]:
  - @atproto/api@0.18.9
  - @atproto/bsky@0.0.204
  - @atproto/pds@0.4.200
  - @atproto/common-web@0.4.8
  - @atproto/xrpc-server@0.10.5

## 0.3.197

### Patch Changes

- Updated dependencies [[`dd0fe8d`](https://github.com/bluesky-social/atproto/commit/dd0fe8d5e74e19b2cb37aa6a307b88f1f6bd1c9c)]:
  - @atproto/bsky@0.0.203
  - @atproto/pds@0.4.199

## 0.3.196

### Patch Changes

- Updated dependencies [[`45928bf`](https://github.com/bluesky-social/atproto/commit/45928bfcd6d220216078d5106f134fc3a81f564b)]:
  - @atproto/bsky@0.0.202
  - @atproto/pds@0.4.199

## 0.3.195

### Patch Changes

- Updated dependencies [[`39fa570`](https://github.com/bluesky-social/atproto/commit/39fa57080fa04aa547b093cfeaaced3e2e62fc41), [`f4cef84`](https://github.com/bluesky-social/atproto/commit/f4cef84494114ca927c66428920ca3dc24ad2b1e), [`6fab394`](https://github.com/bluesky-social/atproto/commit/6fab3940f6d09b4e9888e6c4140a70d3e4ebcb00)]:
  - @atproto/api@0.18.6
  - @atproto/pds@0.4.199
  - @atproto/bsky@0.0.201

## 0.3.194

### Patch Changes

- Updated dependencies [[`d551b0e`](https://github.com/bluesky-social/atproto/commit/d551b0e3527714c111c3ec6e4c90ad7f46369fab), [`693784c`](https://github.com/bluesky-social/atproto/commit/693784c3a0dee4b6a29aa1e018fce682dcae148f), [`380aa3b`](https://github.com/bluesky-social/atproto/commit/380aa3bfe73b5c4e59961c27ae988786b69c129d), [`cfa01ed`](https://github.com/bluesky-social/atproto/commit/cfa01edb9cd769b49327b8875b890d84fa8956d2), [`308f432`](https://github.com/bluesky-social/atproto/commit/308f432f7aef196b4df0a6dc7c5367ab5a8b8964), [`a6e16cd`](https://github.com/bluesky-social/atproto/commit/a6e16cd0cd3029caf63ce2312dc5207532654763), [`7eb99f2`](https://github.com/bluesky-social/atproto/commit/7eb99f2ac7049ddf8aea050e77e0236c1277909a)]:
  - @atproto/lexicon@0.6.0
  - @atproto/common-web@0.4.7
  - @atproto/api@0.18.5
  - @atproto/ozone@0.1.160
  - @atproto/pds@0.4.198
  - @atproto/xrpc-server@0.10.3
  - @atproto/bsky@0.0.200
  - @atproto/sync@0.1.39

## 0.3.193

### Patch Changes

- Updated dependencies [[`bcae2b7`](https://github.com/bluesky-social/atproto/commit/bcae2b77b68da6dc2ec202651c8bf41fd5769f69), [`d396de0`](https://github.com/bluesky-social/atproto/commit/d396de016d1d55d08cfad1dabd3ffd9eaeea76ea), [`90f1569`](https://github.com/bluesky-social/atproto/commit/90f15698ee63d9a7374f1206754eda5d530873d7)]:
  - @atproto/syntax@0.4.2
  - @atproto/crypto@0.4.5
  - @atproto/bsky@0.0.199
  - @atproto/api@0.18.4
  - @atproto/ozone@0.1.159
  - @atproto/pds@0.4.197
  - @atproto/common-web@0.4.6
  - @atproto/xrpc-server@0.10.2

## 0.3.192

### Patch Changes

- Updated dependencies [[`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7)]:
  - @atproto/common-web@0.4.4
  - @atproto/xrpc-server@0.10.0
  - @atproto/api@0.18.2
  - @atproto/identity@0.4.10
  - @atproto/lexicon@0.5.2
  - @atproto/bsky@0.0.198
  - @atproto/ozone@0.1.157
  - @atproto/pds@0.4.195
  - @atproto/sync@0.1.38
  - @atproto/bsync@0.0.23
  - @atproto/crypto@0.4.4

## 0.3.191

### Patch Changes

- [#4344](https://github.com/bluesky-social/atproto/pull/4344) [`9115325c7`](https://github.com/bluesky-social/atproto/commit/9115325c7b36f0293f87f79bb8edb49f72fec2bc) Thanks [@foysalit](https://github.com/foysalit)! - Add targetServices param to takedown events allowing mods to specify which service to apply takedown on

- Updated dependencies [[`032abf6b5`](https://github.com/bluesky-social/atproto/commit/032abf6b500fd36f3c0fc1af83bf62caae44fa6e), [`9115325c7`](https://github.com/bluesky-social/atproto/commit/9115325c7b36f0293f87f79bb8edb49f72fec2bc), [`1dd20d3a8`](https://github.com/bluesky-social/atproto/commit/1dd20d3a81cda29392d8d63d13082254ec5f68a8)]:
  - @atproto/ozone@0.1.156
  - @atproto/api@0.18.1
  - @atproto/pds@0.4.194
  - @atproto/bsky@0.0.197
  - @atproto/xrpc-server@0.9.6
  - @atproto/sync@0.1.37

## 0.3.190

### Patch Changes

- Updated dependencies [[`f8e56b387`](https://github.com/bluesky-social/atproto/commit/f8e56b387fcd3bc8405225c1bbdef66ca5dc1591), [`3628cebfb`](https://github.com/bluesky-social/atproto/commit/3628cebfbb04ba49f326bbf411a2d15de2900302), [`82e75bf6c`](https://github.com/bluesky-social/atproto/commit/82e75bf6c1b31daa834386edce35c8aa4c787229)]:
  - @atproto/bsky@0.0.196
  - @atproto/ozone@0.1.155
  - @atproto/pds@0.4.193

## 0.3.189

### Patch Changes

- Updated dependencies [[`94ddc8219`](https://github.com/bluesky-social/atproto/commit/94ddc8219c144475df622137ab88895255136eda), [`756ab5d87`](https://github.com/bluesky-social/atproto/commit/756ab5d87fea75e8648a6bdd545d8b441bfb2dd6), [`39b5c08e0`](https://github.com/bluesky-social/atproto/commit/39b5c08e0799468eba0c3bf50f4f5a8104c35f34)]:
  - @atproto/api@0.18.0
  - @atproto/sync@0.1.36
  - @atproto/bsky@0.0.195
  - @atproto/ozone@0.1.154
  - @atproto/pds@0.4.192

## 0.3.188

### Patch Changes

- Updated dependencies [[`15fe80c39`](https://github.com/bluesky-social/atproto/commit/15fe80c39ff428652dfaa6b30c0bdb59a145aac6)]:
  - @atproto/api@0.17.7
  - @atproto/bsky@0.0.194
  - @atproto/ozone@0.1.153
  - @atproto/pds@0.4.191

## 0.3.187

### Patch Changes

- Updated dependencies [[`7c1429fe3`](https://github.com/bluesky-social/atproto/commit/7c1429fe36226d0d57e57c037ba4221d2fbd57ee), [`cdb6b27fc`](https://github.com/bluesky-social/atproto/commit/cdb6b27fc6be1e858476d8c55fd0c37561b972b4)]:
  - @atproto/api@0.17.6
  - @atproto/bsky@0.0.193
  - @atproto/ozone@0.1.152
  - @atproto/pds@0.4.190

## 0.3.186

### Patch Changes

- [#4279](https://github.com/bluesky-social/atproto/pull/4279) [`601401afc`](https://github.com/bluesky-social/atproto/commit/601401afce9f4da2e8a257f8dcca996dd64e6031) Thanks [@foysalit](https://github.com/foysalit)! - Add strike system to ozone

- Updated dependencies [[`601401afc`](https://github.com/bluesky-social/atproto/commit/601401afce9f4da2e8a257f8dcca996dd64e6031)]:
  - @atproto/ozone@0.1.151
  - @atproto/api@0.17.5
  - @atproto/pds@0.4.189
  - @atproto/bsky@0.0.192

## 0.3.185

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.188
  - @atproto/bsky@0.0.191
  - @atproto/ozone@0.1.150

## 0.3.184

### Patch Changes

- Updated dependencies [[`a8e307ef4`](https://github.com/bluesky-social/atproto/commit/a8e307ef4851b164ee38bb5149343631e329f143)]:
  - @atproto/api@0.17.4
  - @atproto/pds@0.4.187
  - @atproto/bsky@0.0.191
  - @atproto/ozone@0.1.150

## 0.3.183

### Patch Changes

- Updated dependencies [[`ca768fe1b`](https://github.com/bluesky-social/atproto/commit/ca768fe1b0ba1662140b6eea550683d8675fa56e), [`386f583cf`](https://github.com/bluesky-social/atproto/commit/386f583cffa2c596a12be4e98dde498f3b8670f6)]:
  - @atproto/ozone@0.1.149
  - @atproto/api@0.17.3
  - @atproto/bsky@0.0.190
  - @atproto/pds@0.4.186

## 0.3.182

### Patch Changes

- Updated dependencies [[`1cb5b9b80`](https://github.com/bluesky-social/atproto/commit/1cb5b9b80c20a054f7fbacd89d0d440dc2241d81)]:
  - @atproto/ozone@0.1.148
  - @atproto/api@0.17.2
  - @atproto/bsky@0.0.189
  - @atproto/pds@0.4.185

## 0.3.181

### Patch Changes

- Updated dependencies [[`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`09439d7d6`](https://github.com/bluesky-social/atproto/commit/09439d7d688294ad1a0c78a74b901ba2f7c5f4c3), [`591de1952`](https://github.com/bluesky-social/atproto/commit/591de19524639341a7dd64ee75c482c645c186fd)]:
  - @atproto/api@0.17.1
  - @atproto/ozone@0.1.147
  - @atproto/pds@0.4.184
  - @atproto/bsky@0.0.188

## 0.3.180

### Patch Changes

- Updated dependencies [[`dba2d30e2`](https://github.com/bluesky-social/atproto/commit/dba2d30e2c4ce0eb624f2139b485719d14474940), [`7f38ee03c`](https://github.com/bluesky-social/atproto/commit/7f38ee03c01357686a4ce54cdf8eed4e37074a58)]:
  - @atproto/api@0.17.0
  - @atproto/bsky@0.0.187
  - @atproto/ozone@0.1.146
  - @atproto/pds@0.4.183

## 0.3.179

### Patch Changes

- Updated dependencies [[`1a5d7427b`](https://github.com/bluesky-social/atproto/commit/1a5d7427bf5811a019e7b50c7c2af711b8f2dd33), [`1a5d7427b`](https://github.com/bluesky-social/atproto/commit/1a5d7427bf5811a019e7b50c7c2af711b8f2dd33)]:
  - @atproto/api@0.16.11
  - @atproto/bsky@0.0.186
  - @atproto/pds@0.4.182
  - @atproto/sync@0.1.35
  - @atproto/ozone@0.1.145

## 0.3.178

### Patch Changes

- [#4224](https://github.com/bluesky-social/atproto/pull/4224) [`8dc4caf55`](https://github.com/bluesky-social/atproto/commit/8dc4caf55840578c835b4c851d4a599c15627a78) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Accept profile creation overrides

- [#4181](https://github.com/bluesky-social/atproto/pull/4181) [`86bb25768`](https://github.com/bluesky-social/atproto/commit/86bb25768d9099f06c45960bd46df72120406690) Thanks [@rafaeleyng](https://github.com/rafaeleyng)! - Use static DID for bsky on dev-env

- Updated dependencies [[`8dc4caf55`](https://github.com/bluesky-social/atproto/commit/8dc4caf55840578c835b4c851d4a599c15627a78), [`0c20539c7`](https://github.com/bluesky-social/atproto/commit/0c20539c7185f6070d4337dbda3da92c39a3434f)]:
  - @atproto/api@0.16.10
  - @atproto/pds@0.4.181
  - @atproto/bsky@0.0.185
  - @atproto/ozone@0.1.144

## 0.3.177

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.180
  - @atproto/bsky@0.0.184
  - @atproto/ozone@0.1.143

## 0.3.176

### Patch Changes

- Updated dependencies [[`cf4117966`](https://github.com/bluesky-social/atproto/commit/cf4117966c1b1c1786a25bb352c12ad57b617a05), [`cf4117966`](https://github.com/bluesky-social/atproto/commit/cf4117966c1b1c1786a25bb352c12ad57b617a05)]:
  - @atproto/pds@0.4.179
  - @atproto/bsky@0.0.184
  - @atproto/ozone@0.1.143

## 0.3.175

### Patch Changes

- Updated dependencies [[`ff30786af`](https://github.com/bluesky-social/atproto/commit/ff30786af6f72ad6506939bfca01a3f55a096c1c)]:
  - @atproto/api@0.16.9
  - @atproto/pds@0.4.178
  - @atproto/bsky@0.0.184
  - @atproto/ozone@0.1.143

## 0.3.174

### Patch Changes

- Updated dependencies [[`55cc15cdd`](https://github.com/bluesky-social/atproto/commit/55cc15cdd664865d53f027e63708226012dc39ef)]:
  - @atproto/ozone@0.1.142

## 0.3.173

### Patch Changes

- Updated dependencies [[`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099), [`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099), [`a5b20f021`](https://github.com/bluesky-social/atproto/commit/a5b20f0218bd13e3c5d7681de2263dcc850b7523), [`6d7bf4bff`](https://github.com/bluesky-social/atproto/commit/6d7bf4bffc3fee7a1fca488e6b75699385a04f37), [`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099), [`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099), [`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099)]:
  - @atproto/pds@0.4.177
  - @atproto/ozone@0.1.141
  - @atproto/bsky@0.0.183
  - @atproto/api@0.16.8
  - @atproto/common-web@0.4.3
  - @atproto/sync@0.1.34
  - @atproto/identity@0.4.9
  - @atproto/lexicon@0.5.1
  - @atproto/bsync@0.0.22
  - @atproto/crypto@0.4.4
  - @atproto/xrpc-server@0.9.5

## 0.3.172

### Patch Changes

- Updated dependencies [[`09717f29a`](https://github.com/bluesky-social/atproto/commit/09717f29ac7ca742c9c3310980dbe4d112b7597f)]:
  - @atproto/api@0.16.7
  - @atproto/bsky@0.0.182
  - @atproto/ozone@0.1.140
  - @atproto/pds@0.4.176

## 0.3.171

### Patch Changes

- Updated dependencies [[`d54d278ab`](https://github.com/bluesky-social/atproto/commit/d54d278abd679fbb44ff795d02b53b7caab31301)]:
  - @atproto/pds@0.4.175
  - @atproto/bsky@0.0.181
  - @atproto/ozone@0.1.139

## 0.3.170

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.174
  - @atproto/bsky@0.0.181
  - @atproto/ozone@0.1.139

## 0.3.169

### Patch Changes

- [#4108](https://github.com/bluesky-social/atproto/pull/4108) [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Disable thread v2 mock data

- Updated dependencies [[`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d), [`f9dc9aa4c`](https://github.com/bluesky-social/atproto/commit/f9dc9aa4c9eaf2f82d140fbf011a9015e7f1a00d)]:
  - @atproto/lexicon@0.5.0
  - @atproto/syntax@0.4.1
  - @atproto/api@0.16.6
  - @atproto/bsky@0.0.181
  - @atproto/ozone@0.1.139
  - @atproto/pds@0.4.173
  - @atproto/sync@0.1.33
  - @atproto/xrpc-server@0.9.4
  - @atproto/bsync@0.0.21

## 0.3.168

### Patch Changes

- Updated dependencies [[`66dbf8db6`](https://github.com/bluesky-social/atproto/commit/66dbf8db6dd9defeee140accd2e7b25d13feb8b6)]:
  - @atproto/ozone@0.1.138
  - @atproto/bsky@0.0.180
  - @atproto/api@0.16.5
  - @atproto/pds@0.4.172

## 0.3.167

### Patch Changes

- [#4145](https://github.com/bluesky-social/atproto/pull/4145) [`0f2944305`](https://github.com/bluesky-social/atproto/commit/0f2944305f8479ee51c5ae5a418ee8d67cabcaaf) Thanks [@estrattonbailey](https://github.com/estrattonbailey)! - Expose AppView DID in dev-env

## 0.3.166

### Patch Changes

- Updated dependencies [[`e1967c1c2`](https://github.com/bluesky-social/atproto/commit/e1967c1c2abb03bb84de424d01042c40a599b5b3), [`2104d9033`](https://github.com/bluesky-social/atproto/commit/2104d9033e2e1a3a7b821c1f0c5c8ffac5832d59), [`c0126f4a8`](https://github.com/bluesky-social/atproto/commit/c0126f4a84940826a1d7511802cdc69260ed46df)]:
  - @atproto/pds@0.4.171
  - @atproto/lexicon@0.4.14
  - @atproto/bsky@0.0.179
  - @atproto/ozone@0.1.137
  - @atproto/api@0.16.4
  - @atproto/sync@0.1.32
  - @atproto/xrpc-server@0.9.3

## 0.3.165

### Patch Changes

- Updated dependencies [[`331a356ce`](https://github.com/bluesky-social/atproto/commit/331a356ce27ff1d0b24747b0c16f3b54b07a0a12), [`3156ddf61`](https://github.com/bluesky-social/atproto/commit/3156ddf61519fede9ed148478f082184a1e3242e), [`331a356ce`](https://github.com/bluesky-social/atproto/commit/331a356ce27ff1d0b24747b0c16f3b54b07a0a12)]:
  - @atproto/sync@0.1.31
  - @atproto/ozone@0.1.136
  - @atproto/api@0.16.3
  - @atproto/pds@0.4.170
  - @atproto/lexicon@0.4.13
  - @atproto/bsky@0.0.178
  - @atproto/xrpc-server@0.9.2

## 0.3.164

### Patch Changes

- Updated dependencies [[`369a20116`](https://github.com/bluesky-social/atproto/commit/369a2011615bd98a2a45c8600be45228d857a524), [`369a20116`](https://github.com/bluesky-social/atproto/commit/369a2011615bd98a2a45c8600be45228d857a524), [`75162ffb9`](https://github.com/bluesky-social/atproto/commit/75162ffb9e35bf56b3f3cb19a12ebd495bdc0af8)]:
  - @atproto/pds@0.4.169
  - @atproto/bsky@0.0.177
  - @atproto/ozone@0.1.135

## 0.3.163

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.168
  - @atproto/bsky@0.0.177
  - @atproto/ozone@0.1.135

## 0.3.162

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.167
  - @atproto/bsky@0.0.177
  - @atproto/ozone@0.1.135

## 0.3.161

### Patch Changes

- Updated dependencies [[`1899b1fc1`](https://github.com/bluesky-social/atproto/commit/1899b1fc16bc5cd7bb930ec697898766c3a05add), [`1899b1fc1`](https://github.com/bluesky-social/atproto/commit/1899b1fc16bc5cd7bb930ec697898766c3a05add)]:
  - @atproto/pds@0.4.166
  - @atproto/bsky@0.0.177
  - @atproto/ozone@0.1.135

## 0.3.160

### Patch Changes

- Updated dependencies [[`c370d933b`](https://github.com/bluesky-social/atproto/commit/c370d933b76b4e15b83a82b40d1b6a32bd54add6)]:
  - @atproto/api@0.16.2
  - @atproto/bsky@0.0.177
  - @atproto/ozone@0.1.135
  - @atproto/pds@0.4.165

## 0.3.159

### Patch Changes

- Updated dependencies [[`82e3e7bf6`](https://github.com/bluesky-social/atproto/commit/82e3e7bf6bd16ddee6bf684ad10160593b1b0671), [`82e3e7bf6`](https://github.com/bluesky-social/atproto/commit/82e3e7bf6bd16ddee6bf684ad10160593b1b0671), [`171efadb4`](https://github.com/bluesky-social/atproto/commit/171efadb49f842aa8ff3bf9d790caa6e0e0456ef), [`82e3e7bf6`](https://github.com/bluesky-social/atproto/commit/82e3e7bf6bd16ddee6bf684ad10160593b1b0671)]:
  - @atproto/xrpc-server@0.9.1
  - @atproto/ozone@0.1.134
  - @atproto/bsky@0.0.176
  - @atproto/api@0.16.1
  - @atproto/pds@0.4.164
  - @atproto/sync@0.1.30

## 0.3.158

### Patch Changes

- Updated dependencies [[`9751eebd7`](https://github.com/bluesky-social/atproto/commit/9751eebd718066984a91046b63e410caecd64022)]:
  - @atproto/api@0.16.0
  - @atproto/bsky@0.0.175
  - @atproto/ozone@0.1.133
  - @atproto/pds@0.4.163

## 0.3.157

### Patch Changes

- Updated dependencies [[`8787fd9de`](https://github.com/bluesky-social/atproto/commit/8787fd9dea769716412c9883e355cd496664bc6e), [`dc84906c8`](https://github.com/bluesky-social/atproto/commit/dc84906c865e8a97939a909dd3f75decde538363)]:
  - @atproto/bsky@0.0.174
  - @atproto/api@0.15.27
  - @atproto/pds@0.4.162
  - @atproto/ozone@0.1.132

## 0.3.156

### Patch Changes

- Updated dependencies [[`77c6dffd0`](https://github.com/bluesky-social/atproto/commit/77c6dffd0b3577a0fbdc5f0975c9eeb2a46b55c9)]:
  - @atproto/bsky@0.0.173
  - @atproto/pds@0.4.161

## 0.3.155

### Patch Changes

- [#4048](https://github.com/bluesky-social/atproto/pull/4048) [`3b356c509`](https://github.com/bluesky-social/atproto/commit/3b356c5096a269f1be6c4e69bdee7f5d14eb5d7e) Thanks [@foysalit](https://github.com/foysalit)! - Add externalId to ozone events for deduping events per subject and event type

- Updated dependencies [[`2aecd2b29`](https://github.com/bluesky-social/atproto/commit/2aecd2b290849bf8fbef223464862732cc04d139), [`083566ddf`](https://github.com/bluesky-social/atproto/commit/083566ddfc3c9263423ebd5e59bfdbfe7b091c82), [`3b356c509`](https://github.com/bluesky-social/atproto/commit/3b356c5096a269f1be6c4e69bdee7f5d14eb5d7e), [`5ae998797`](https://github.com/bluesky-social/atproto/commit/5ae9987972b7ab8f9d6740886ed56b552d5664dd)]:
  - @atproto/bsky@0.0.172
  - @atproto/ozone@0.1.131
  - @atproto/api@0.15.26
  - @atproto/pds@0.4.161

## 0.3.154

### Patch Changes

- Updated dependencies [[`88c136427`](https://github.com/bluesky-social/atproto/commit/88c136427451a20d21812a1aa88a70cf21904138)]:
  - @atproto/api@0.15.25
  - @atproto/bsky@0.0.171
  - @atproto/ozone@0.1.130
  - @atproto/pds@0.4.160

## 0.3.153

### Patch Changes

- Updated dependencies [[`5ed4a8859`](https://github.com/bluesky-social/atproto/commit/5ed4a885963f082a642e2cfb2fcc824e708fff90), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`34d7a0846`](https://github.com/bluesky-social/atproto/commit/34d7a0846bb14bb36a8cc2747fb7ce73005e59d1), [`ad18fc171`](https://github.com/bluesky-social/atproto/commit/ad18fc171e5d6acfb29694352a101f577689e0ad), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20), [`8ef976d38`](https://github.com/bluesky-social/atproto/commit/8ef976d3852df4bfa376e515e131cc0810a42f20)]:
  - @atproto/xrpc-server@0.9.0
  - @atproto/api@0.15.24
  - @atproto/ozone@0.1.129
  - @atproto/pds@0.4.159
  - @atproto/lexicon@0.4.12
  - @atproto/bsky@0.0.170
  - @atproto/sync@0.1.29

## 0.3.152

### Patch Changes

- Updated dependencies [[`0c0381a2b`](https://github.com/bluesky-social/atproto/commit/0c0381a2bb9b9dc14ca6c1c8c4a6b966f0d516e8)]:
  - @atproto/ozone@0.1.128
  - @atproto/bsky@0.0.169
  - @atproto/api@0.15.23
  - @atproto/pds@0.4.158

## 0.3.151

### Patch Changes

- Updated dependencies [[`02c358d0c`](https://github.com/bluesky-social/atproto/commit/02c358d0ca280922c20da5be1e23b4aa9e90a30b)]:
  - @atproto/ozone@0.1.127
  - @atproto/api@0.15.22
  - @atproto/pds@0.4.157
  - @atproto/bsky@0.0.168

## 0.3.150

### Patch Changes

- Updated dependencies [[`d344723a1`](https://github.com/bluesky-social/atproto/commit/d344723a1018b2436b5453526397936bd587a2e2)]:
  - @atproto/api@0.15.21
  - @atproto/bsky@0.0.167
  - @atproto/ozone@0.1.126
  - @atproto/pds@0.4.156

## 0.3.149

### Patch Changes

- Updated dependencies [[`bb65f7a6e`](https://github.com/bluesky-social/atproto/commit/bb65f7a6e22ceedb57c74a18cf0539c1dd04c0a7)]:
  - @atproto/ozone@0.1.125
  - @atproto/bsky@0.0.166
  - @atproto/api@0.15.20
  - @atproto/pds@0.4.155

## 0.3.148

### Patch Changes

- Updated dependencies [[`376778a92`](https://github.com/bluesky-social/atproto/commit/376778a92f08fb6709c4cde736bfaca7393a72e1)]:
  - @atproto/api@0.15.19
  - @atproto/bsky@0.0.165
  - @atproto/ozone@0.1.124
  - @atproto/pds@0.4.154

## 0.3.147

### Patch Changes

- Updated dependencies [[`e3e31b2b9`](https://github.com/bluesky-social/atproto/commit/e3e31b2b9bf8c4de6b2d7fa992c3b3795686ea72)]:
  - @atproto/api@0.15.18
  - @atproto/bsky@0.0.164
  - @atproto/ozone@0.1.123
  - @atproto/pds@0.4.153

## 0.3.146

### Patch Changes

- Updated dependencies [[`f792b9193`](https://github.com/bluesky-social/atproto/commit/f792b919386341d0dc4dcf873506f088af61ae16), [`6cd120206`](https://github.com/bluesky-social/atproto/commit/6cd12020657bfb5f87e97cd16e4abb379b64f60b)]:
  - @atproto/pds@0.4.152
  - @atproto/ozone@0.1.122
  - @atproto/bsky@0.0.163
  - @atproto/api@0.15.17
  - @atproto/sync@0.1.28

## 0.3.145

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.151
  - @atproto/bsky@0.0.162
  - @atproto/sync@0.1.27
  - @atproto/ozone@0.1.121

## 0.3.144

### Patch Changes

- Updated dependencies [[`97ef11657`](https://github.com/bluesky-social/atproto/commit/97ef116571909c95713017bcd7b621c8afbc90ef)]:
  - @atproto/ozone@0.1.121
  - @atproto/bsky@0.0.161
  - @atproto/api@0.15.16
  - @atproto/pds@0.4.150

## 0.3.143

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.149
  - @atproto/bsky@0.0.160
  - @atproto/sync@0.1.26
  - @atproto/ozone@0.1.120

## 0.3.142

### Patch Changes

- Updated dependencies [[`7f1316748`](https://github.com/bluesky-social/atproto/commit/7f1316748dedb512ae739ad51b95644baa39fe80), [`7f1316748`](https://github.com/bluesky-social/atproto/commit/7f1316748dedb512ae739ad51b95644baa39fe80)]:
  - @atproto/api@0.15.15
  - @atproto/pds@0.4.148
  - @atproto/bsky@0.0.159
  - @atproto/ozone@0.1.120

## 0.3.141

### Patch Changes

- Updated dependencies [[`0286f7ee3`](https://github.com/bluesky-social/atproto/commit/0286f7ee3d56ae50cfe0b70add60cf4785587b3c), [`b675fbbf1`](https://github.com/bluesky-social/atproto/commit/b675fbbf17e000fad2b38a52db550702830a807d), [`0286f7ee3`](https://github.com/bluesky-social/atproto/commit/0286f7ee3d56ae50cfe0b70add60cf4785587b3c), [`0286f7ee3`](https://github.com/bluesky-social/atproto/commit/0286f7ee3d56ae50cfe0b70add60cf4785587b3c), [`0286f7ee3`](https://github.com/bluesky-social/atproto/commit/0286f7ee3d56ae50cfe0b70add60cf4785587b3c), [`0286f7ee3`](https://github.com/bluesky-social/atproto/commit/0286f7ee3d56ae50cfe0b70add60cf4785587b3c)]:
  - @atproto/xrpc-server@0.8.0
  - @atproto/pds@0.4.147
  - @atproto/bsky@0.0.158
  - @atproto/ozone@0.1.119
  - @atproto/sync@0.1.25

## 0.3.140

### Patch Changes

- Updated dependencies [[`a48671e73`](https://github.com/bluesky-social/atproto/commit/a48671e730681f692a88053e8f137bd9e2aed5f1)]:
  - @atproto/ozone@0.1.118
  - @atproto/bsky@0.0.157
  - @atproto/api@0.15.14
  - @atproto/pds@0.4.146

## 0.3.139

### Patch Changes

- Updated dependencies [[`c6eb8a12e`](https://github.com/bluesky-social/atproto/commit/c6eb8a12e291c88fea79da447f9da8608d02300d), [`598fcb693`](https://github.com/bluesky-social/atproto/commit/598fcb693d154fe4222f84a3ad24ed3d0b19c58d)]:
  - @atproto/bsky@0.0.156
  - @atproto/api@0.15.13
  - @atproto/pds@0.4.145
  - @atproto/ozone@0.1.117

## 0.3.138

### Patch Changes

- Updated dependencies [[`9214bd017`](https://github.com/bluesky-social/atproto/commit/9214bd01705381aed6b5bde2900d6dc5486b6e9f), [`3fa2ee3b6`](https://github.com/bluesky-social/atproto/commit/3fa2ee3b6a382709b10921da53e69a901bccbb05)]:
  - @atproto/xrpc-server@0.7.19
  - @atproto/pds@0.4.144
  - @atproto/bsky@0.0.155
  - @atproto/ozone@0.1.116
  - @atproto/sync@0.1.24

## 0.3.137

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.143
  - @atproto/bsky@0.0.154
  - @atproto/ozone@0.1.115

## 0.3.136

### Patch Changes

- Updated dependencies [[`a5cd018bd`](https://github.com/bluesky-social/atproto/commit/a5cd018bd5f237221902ab1b6956b46233c92187)]:
  - @atproto/bsync@0.0.20
  - @atproto/bsky@0.0.154
  - @atproto/api@0.15.12
  - @atproto/pds@0.4.142
  - @atproto/ozone@0.1.115

## 0.3.135

### Patch Changes

- Updated dependencies [[`a978681fd`](https://github.com/bluesky-social/atproto/commit/a978681fde1c138a5298bae77e5dc36ce155f955), [`06bf684a4`](https://github.com/bluesky-social/atproto/commit/06bf684a4a3fd2b8c73d2729e4951cedca8cba5e)]:
  - @atproto/api@0.15.11
  - @atproto/pds@0.4.141
  - @atproto/bsky@0.0.153
  - @atproto/ozone@0.1.114

## 0.3.134

### Patch Changes

- Updated dependencies [[`1dae6c59a`](https://github.com/bluesky-social/atproto/commit/1dae6c59abe0e5aa4a7b7d0cc1dfee88f458d4b9), [`1dae6c59a`](https://github.com/bluesky-social/atproto/commit/1dae6c59abe0e5aa4a7b7d0cc1dfee88f458d4b9)]:
  - @atproto/api@0.15.10
  - @atproto/bsky@0.0.152
  - @atproto/ozone@0.1.113
  - @atproto/pds@0.4.140

## 0.3.133

### Patch Changes

- [#3882](https://github.com/bluesky-social/atproto/pull/3882) [`79a75bb1e`](https://github.com/bluesky-social/atproto/commit/79a75bb1ed8fc14cefa246621fe1faeebf3fc159) Thanks [@mozzius](https://github.com/mozzius)! - add a "via" field to reposts and likes allowing a reference a repost, and then give a notification when a repost is liked or reposted.

- Updated dependencies [[`79a75bb1e`](https://github.com/bluesky-social/atproto/commit/79a75bb1ed8fc14cefa246621fe1faeebf3fc159)]:
  - @atproto/ozone@0.1.112
  - @atproto/bsky@0.0.151
  - @atproto/api@0.15.9
  - @atproto/pds@0.4.139

## 0.3.132

### Patch Changes

- Updated dependencies [[`80f402f36`](https://github.com/bluesky-social/atproto/commit/80f402f3663af08fd048300738d04c67aa2b9cb8), [`8318c5718`](https://github.com/bluesky-social/atproto/commit/8318c57187a1fed443be73bfd7639f49febc7337), [`8318c5718`](https://github.com/bluesky-social/atproto/commit/8318c57187a1fed443be73bfd7639f49febc7337), [`eab7c9fb8`](https://github.com/bluesky-social/atproto/commit/eab7c9fb8a9fed4017455ea06666c919aea61336)]:
  - @atproto/bsky@0.0.150
  - @atproto/api@0.15.8
  - @atproto/pds@0.4.138
  - @atproto/ozone@0.1.111

## 0.3.131

### Patch Changes

- Updated dependencies [[`86b315388`](https://github.com/bluesky-social/atproto/commit/86b3153884099ceeb0cfdb9d2bfdd447c39fb35a), [`efc64ba92`](https://github.com/bluesky-social/atproto/commit/efc64ba92511933c2100b45c0e7f4bcae9199240)]:
  - @atproto/api@0.15.7
  - @atproto/pds@0.4.137
  - @atproto/bsky@0.0.149
  - @atproto/ozone@0.1.110

## 0.3.130

### Patch Changes

- Updated dependencies [[`088d06204`](https://github.com/bluesky-social/atproto/commit/088d06204f779412b94ae3363ff548a6c8d1299a)]:
  - @atproto/pds@0.4.136
  - @atproto/bsky@0.0.148
  - @atproto/ozone@0.1.109

## 0.3.129

### Patch Changes

- Updated dependencies [[`cc485d296`](https://github.com/bluesky-social/atproto/commit/cc485d29638488928b5efec3d4b0627040589812), [`ab4e72084`](https://github.com/bluesky-social/atproto/commit/ab4e72084dd0ea1eb12b45cbb913595434b88675), [`3301a2697`](https://github.com/bluesky-social/atproto/commit/3301a2697f2ad32d4912ba4781c515755cf1386e), [`eccbce278`](https://github.com/bluesky-social/atproto/commit/eccbce278da72c3fbbf8fbbcfcafe76ae28dcd6c), [`cc485d296`](https://github.com/bluesky-social/atproto/commit/cc485d29638488928b5efec3d4b0627040589812), [`b5afb723b`](https://github.com/bluesky-social/atproto/commit/b5afb723be392d236799bbcb6a55956bd12316ba), [`3a65b68f7`](https://github.com/bluesky-social/atproto/commit/3a65b68f7dc63c8bfbea0ae615f8ae984272f2e4)]:
  - @atproto/common-web@0.4.2
  - @atproto/bsky@0.0.148
  - @atproto/pds@0.4.135
  - @atproto/ozone@0.1.109
  - @atproto/lexicon@0.4.11
  - @atproto/xrpc-server@0.7.18
  - @atproto/api@0.15.6
  - @atproto/identity@0.4.8
  - @atproto/sync@0.1.23
  - @atproto/bsync@0.0.19
  - @atproto/crypto@0.4.4

## 0.3.128

### Patch Changes

- [#3765](https://github.com/bluesky-social/atproto/pull/3765) [`45354c84f`](https://github.com/bluesky-social/atproto/commit/45354c84f898d79f58c14b5c0da3661beb7353f9) Thanks [@foysalit](https://github.com/foysalit)! - Add verification lexicons to ozone

- Updated dependencies [[`45354c84f`](https://github.com/bluesky-social/atproto/commit/45354c84f898d79f58c14b5c0da3661beb7353f9), [`45354c84f`](https://github.com/bluesky-social/atproto/commit/45354c84f898d79f58c14b5c0da3661beb7353f9)]:
  - @atproto/ozone@0.1.108
  - @atproto/api@0.15.5
  - @atproto/pds@0.4.134
  - @atproto/xrpc-server@0.7.17
  - @atproto/bsky@0.0.147
  - @atproto/sync@0.1.22

## 0.3.127

### Patch Changes

- Updated dependencies [[`da168588d`](https://github.com/bluesky-social/atproto/commit/da168588de59e5048d255866205bd16c5ab5f95c), [`7af77f3ed`](https://github.com/bluesky-social/atproto/commit/7af77f3edfe52f77729f61de4188e8375f03b4ef)]:
  - @atproto/xrpc-server@0.7.16
  - @atproto/ozone@0.1.107
  - @atproto/api@0.15.4
  - @atproto/bsky@0.0.146
  - @atproto/pds@0.4.133
  - @atproto/sync@0.1.21

## 0.3.126

### Patch Changes

- Updated dependencies [[`9ef52d829`](https://github.com/bluesky-social/atproto/commit/9ef52d82923c9c82a73f39690182bd7f75bbc67a)]:
  - @atproto/bsky@0.0.145
  - @atproto/pds@0.4.132

## 0.3.125

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.132
  - @atproto/bsky@0.0.144
  - @atproto/ozone@0.1.106

## 0.3.124

### Patch Changes

- [#3773](https://github.com/bluesky-social/atproto/pull/3773) [`0087dc1c0`](https://github.com/bluesky-social/atproto/commit/0087dc1c0bafad1d0a0a1a16683d250dea031bf9) Thanks [@rafaelbsky](https://github.com/rafaelbsky)! - Add verification notifications

- Updated dependencies [[`0087dc1c0`](https://github.com/bluesky-social/atproto/commit/0087dc1c0bafad1d0a0a1a16683d250dea031bf9)]:
  - @atproto/bsky@0.0.144
  - @atproto/api@0.15.3
  - @atproto/pds@0.4.131
  - @atproto/ozone@0.1.106

## 0.3.123

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.130
  - @atproto/bsky@0.0.143
  - @atproto/ozone@0.1.105

## 0.3.122

### Patch Changes

- [#3764](https://github.com/bluesky-social/atproto/pull/3764) [`30f9b6690`](https://github.com/bluesky-social/atproto/commit/30f9b6690e0e2c5810772e94e631322b9d89c65a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use white as primary contrast color

- Updated dependencies [[`30f9b6690`](https://github.com/bluesky-social/atproto/commit/30f9b6690e0e2c5810772e94e631322b9d89c65a), [`6db9faa4a`](https://github.com/bluesky-social/atproto/commit/6db9faa4a121b573fa73e29e41dd1c183543f7f8)]:
  - @atproto/pds@0.4.129
  - @atproto/bsky@0.0.143
  - @atproto/ozone@0.1.105

## 0.3.121

### Patch Changes

- Updated dependencies [[`553c988f1`](https://github.com/bluesky-social/atproto/commit/553c988f1d226b3d2fbe94c117b088f5c82db794)]:
  - @atproto/api@0.15.2
  - @atproto/bsky@0.0.143
  - @atproto/ozone@0.1.105
  - @atproto/pds@0.4.128

## 0.3.120

### Patch Changes

- Updated dependencies [[`688268b6a`](https://github.com/bluesky-social/atproto/commit/688268b6a5ee30f0922ee152ffbd26583d164ae4), [`8d99915ce`](https://github.com/bluesky-social/atproto/commit/8d99915ce02c73b9b37bf121ccd2703fa14a906a)]:
  - @atproto/api@0.15.1
  - @atproto/pds@0.4.127
  - @atproto/bsky@0.0.142
  - @atproto/ozone@0.1.104

## 0.3.119

### Patch Changes

- Updated dependencies [[`23462184d`](https://github.com/bluesky-social/atproto/commit/23462184dc941ba2fc3b4d054985a53715585020)]:
  - @atproto/api@0.15.0
  - @atproto/bsky@0.0.141
  - @atproto/ozone@0.1.103
  - @atproto/pds@0.4.126

## 0.3.118

### Patch Changes

- Updated dependencies [[`1e461eab0`](https://github.com/bluesky-social/atproto/commit/1e461eab033f728f537db554b3072b7eda7e5e8f), [`0759f0fee`](https://github.com/bluesky-social/atproto/commit/0759f0feeded73cfc15d4eb4231bd74354076ea4)]:
  - @atproto/ozone@0.1.102
  - @atproto/bsky@0.0.140
  - @atproto/pds@0.4.125

## 0.3.117

### Patch Changes

- Updated dependencies [[`371e04aad`](https://github.com/bluesky-social/atproto/commit/371e04aad2a3e8ae3fe185ce15fc8eb051cab78e)]:
  - @atproto/pds@0.4.124
  - @atproto/bsky@0.0.139
  - @atproto/ozone@0.1.101

## 0.3.116

### Patch Changes

- Updated dependencies [[`fc61662d7`](https://github.com/bluesky-social/atproto/commit/fc61662d7b88597f78383e37ee54264a8bb4b670), [`ca07871c4`](https://github.com/bluesky-social/atproto/commit/ca07871c487abc99fe7b7f8671aa8d98eb5dc4bb)]:
  - @atproto/api@0.14.22
  - @atproto/bsky@0.0.139
  - @atproto/ozone@0.1.101
  - @atproto/pds@0.4.123

## 0.3.115

### Patch Changes

- Updated dependencies [[`8b7bf7e8f`](https://github.com/bluesky-social/atproto/commit/8b7bf7e8f0e5447c68633a87a2a3cff99f9e7e1c)]:
  - @atproto/bsky@0.0.138
  - @atproto/api@0.14.21
  - @atproto/pds@0.4.122
  - @atproto/ozone@0.1.100

## 0.3.114

### Patch Changes

- Updated dependencies [[`0e681d303`](https://github.com/bluesky-social/atproto/commit/0e681d3036fd0b35c6d2198638392051b2ce4c81)]:
  - @atproto/bsky@0.0.137
  - @atproto/api@0.14.20
  - @atproto/pds@0.4.121
  - @atproto/ozone@0.1.99

## 0.3.113

### Patch Changes

- Updated dependencies [[`4db923ca1`](https://github.com/bluesky-social/atproto/commit/4db923ca1c4fadd31d41c851933659e5186ee144), [`efb302db1`](https://github.com/bluesky-social/atproto/commit/efb302db1a615b68795c725a22489dbd0400e011)]:
  - @atproto/common-web@0.4.1
  - @atproto/bsky@0.0.136
  - @atproto/api@0.14.19
  - @atproto/identity@0.4.7
  - @atproto/lexicon@0.4.10
  - @atproto/pds@0.4.120
  - @atproto/sync@0.1.20
  - @atproto/ozone@0.1.98
  - @atproto/bsync@0.0.18
  - @atproto/crypto@0.4.4
  - @atproto/xrpc-server@0.7.15

## 0.3.112

### Patch Changes

- Updated dependencies [[`04b6230cd`](https://github.com/bluesky-social/atproto/commit/04b6230cd2fbfe4a06cb00ab8ccb8e6c87c6c546)]:
  - @atproto/bsky@0.0.135
  - @atproto/api@0.14.18
  - @atproto/pds@0.4.119
  - @atproto/ozone@0.1.97

## 0.3.111

### Patch Changes

- Updated dependencies [[`bdbd3c3e3`](https://github.com/bluesky-social/atproto/commit/bdbd3c3e3f8fe8476a3fecac73810554846c938f), [`2b7efb6cb`](https://github.com/bluesky-social/atproto/commit/2b7efb6cb1c93a108570efdafe9d9ec3f1018dfa), [`b0a0f1484`](https://github.com/bluesky-social/atproto/commit/b0a0f1484378adeb5e2aa20b9b6ff2c2eca0f740), [`0eea698be`](https://github.com/bluesky-social/atproto/commit/0eea698bef76520ae4cc0e1f2efbb588a0459556), [`bdbd3c3e3`](https://github.com/bluesky-social/atproto/commit/bdbd3c3e3f8fe8476a3fecac73810554846c938f)]:
  - @atproto/api@0.14.17
  - @atproto/bsky@0.0.134
  - @atproto/pds@0.4.118
  - @atproto/ozone@0.1.96
  - @atproto/sync@0.1.19
  - @atproto/bsync@0.0.17
  - @atproto/crypto@0.4.4
  - @atproto/xrpc-server@0.7.14

## 0.3.110

### Patch Changes

- Updated dependencies [[`652894308`](https://github.com/bluesky-social/atproto/commit/65289430806976ec13177ed9c9f0e883e8f9330c)]:
  - @atproto/ozone@0.1.95
  - @atproto/bsky@0.0.133
  - @atproto/api@0.14.16
  - @atproto/pds@0.4.117

## 0.3.109

### Patch Changes

- Updated dependencies [[`b4ab5011b`](https://github.com/bluesky-social/atproto/commit/b4ab5011bcc64f9f05122a8773806af8e0c13146)]:
  - @atproto/api@0.14.15
  - @atproto/pds@0.4.116
  - @atproto/bsky@0.0.132
  - @atproto/ozone@0.1.94

## 0.3.108

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.115
  - @atproto/bsky@0.0.131
  - @atproto/ozone@0.1.93

## 0.3.107

### Patch Changes

- Updated dependencies [[`9a05892f6`](https://github.com/bluesky-social/atproto/commit/9a05892f6fd405bf6bb96c9c8d2a9a89d5e94bc5)]:
  - @atproto/ozone@0.1.93
  - @atproto/bsky@0.0.131
  - @atproto/api@0.14.14
  - @atproto/pds@0.4.114

## 0.3.106

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.113
  - @atproto/bsky@0.0.130
  - @atproto/ozone@0.1.92

## 0.3.105

### Patch Changes

- Updated dependencies [[`076c2f987`](https://github.com/bluesky-social/atproto/commit/076c2f9872387217806624306e3af08878d1adcd)]:
  - @atproto/ozone@0.1.92
  - @atproto/api@0.14.13
  - @atproto/pds@0.4.112
  - @atproto/bsky@0.0.130

## 0.3.104

### Patch Changes

- Updated dependencies [[`44f5c3639`](https://github.com/bluesky-social/atproto/commit/44f5c3639fcaf73865d21ec4b0c64baa641006c0)]:
  - @atproto/ozone@0.1.91
  - @atproto/bsky@0.0.129
  - @atproto/api@0.14.12
  - @atproto/pds@0.4.111

## 0.3.103

### Patch Changes

- Updated dependencies [[`d87ffc7bf`](https://github.com/bluesky-social/atproto/commit/d87ffc7bfe3c1e792dc84a320544eb2e053d61ce)]:
  - @atproto/api@0.14.11
  - @atproto/bsky@0.0.128
  - @atproto/ozone@0.1.90
  - @atproto/pds@0.4.110

## 0.3.102

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.109
  - @atproto/bsky@0.0.127
  - @atproto/ozone@0.1.89

## 0.3.101

### Patch Changes

- Updated dependencies [[`03fc0aa27`](https://github.com/bluesky-social/atproto/commit/03fc0aa270884523719e67bea701ef19e2dd5696), [`670b6b5de`](https://github.com/bluesky-social/atproto/commit/670b6b5de2bf91e6944761c98eb1126fb6a681ee)]:
  - @atproto/pds@0.4.108
  - @atproto/syntax@0.4.0
  - @atproto/bsky@0.0.127
  - @atproto/ozone@0.1.89
  - @atproto/api@0.14.10
  - @atproto/bsync@0.0.16
  - @atproto/lexicon@0.4.9
  - @atproto/sync@0.1.18
  - @atproto/xrpc-server@0.7.13

## 0.3.100

### Patch Changes

- Updated dependencies [[`0ae7f416e`](https://github.com/bluesky-social/atproto/commit/0ae7f416e8055fe4d05b283449e44457161f6a93)]:
  - @atproto/pds@0.4.107
  - @atproto/api@0.14.9
  - @atproto/bsky@0.0.126
  - @atproto/ozone@0.1.88

## 0.3.99

### Patch Changes

- [#3587](https://github.com/bluesky-social/atproto/pull/3587) [`18fbfa000`](https://github.com/bluesky-social/atproto/commit/18fbfa00057dda9ef4eba77d8b4e87994893c952) Thanks [@foysalit](https://github.com/foysalit)! - Add searchable handle and displayName to ozone team members

- Updated dependencies [[`b20907a70`](https://github.com/bluesky-social/atproto/commit/b20907a7056970ab627e6c661882cb16491801e2), [`d96b03956`](https://github.com/bluesky-social/atproto/commit/d96b03956d5c26c238f586c6bdf257c080f12746), [`18fbfa000`](https://github.com/bluesky-social/atproto/commit/18fbfa00057dda9ef4eba77d8b4e87994893c952), [`eab9c003f`](https://github.com/bluesky-social/atproto/commit/eab9c003f838d43f0135ded9d3ede3f449997597)]:
  - @atproto/sync@0.1.17
  - @atproto/ozone@0.1.88
  - @atproto/api@0.14.9
  - @atproto/pds@0.4.106
  - @atproto/bsky@0.0.126

## 0.3.98

### Patch Changes

- Updated dependencies [[`38320191e`](https://github.com/bluesky-social/atproto/commit/38320191e559f8b928c6e951a9b4a6207240bfc1), [`6bcbb6d8c`](https://github.com/bluesky-social/atproto/commit/6bcbb6d8cd3696280935ff7892d8e191fd21fa49), [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29), [`dc6e4ecb0`](https://github.com/bluesky-social/atproto/commit/dc6e4ecb0e09bbf4bc7a79c6ac43fb6da4166200), [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29)]:
  - @atproto/api@0.14.8
  - @atproto/pds@0.4.105
  - @atproto/syntax@0.3.4
  - @atproto/bsky@0.0.125
  - @atproto/ozone@0.1.87
  - @atproto/bsync@0.0.15
  - @atproto/lexicon@0.4.8
  - @atproto/sync@0.1.16
  - @atproto/xrpc-server@0.7.12

## 0.3.97

### Patch Changes

- Updated dependencies [[`d4e14b7bd`](https://github.com/bluesky-social/atproto/commit/d4e14b7bdc7752476757ecfe96343d146411b784), [`99e2809ca`](https://github.com/bluesky-social/atproto/commit/99e2809ca2ebf70acaa10254f140a8dd0fad4305), [`11d8d21be`](https://github.com/bluesky-social/atproto/commit/11d8d21beac4b79ac44b930197761f9d08dbb492), [`27b0a7be1`](https://github.com/bluesky-social/atproto/commit/27b0a7be1ed1b6e098114791d84ec9dc844db552), [`11d8d21be`](https://github.com/bluesky-social/atproto/commit/11d8d21beac4b79ac44b930197761f9d08dbb492), [`5cce76670`](https://github.com/bluesky-social/atproto/commit/5cce7667058981561340107e0124093203e796e3)]:
  - @atproto/pds@0.4.104
  - @atproto/api@0.14.7
  - @atproto/bsky@0.0.124
  - @atproto/ozone@0.1.86

## 0.3.96

### Patch Changes

- Updated dependencies [[`82d5a2d36`](https://github.com/bluesky-social/atproto/commit/82d5a2d3617c40caab7a18e46c709c4b3c48e7f8)]:
  - @atproto/pds@0.4.103
  - @atproto/bsky@0.0.123
  - @atproto/ozone@0.1.85

## 0.3.95

### Patch Changes

- Updated dependencies [[`44f81f2eb`](https://github.com/bluesky-social/atproto/commit/44f81f2eb9229e21aec4472b3a05e855396dbec5)]:
  - @atproto/api@0.14.6
  - @atproto/bsky@0.0.123
  - @atproto/ozone@0.1.85
  - @atproto/pds@0.4.102

## 0.3.94

### Patch Changes

- Updated dependencies [[`7e3678c08`](https://github.com/bluesky-social/atproto/commit/7e3678c089d2faa1a884a52a4fb80b8116c9854f), [`9b643fbec`](https://github.com/bluesky-social/atproto/commit/9b643fbecac30de5cfdb80d0671bfa55e9f4512a), [`6e382f67a`](https://github.com/bluesky-social/atproto/commit/6e382f67aa73532efadfea80ff96a27b526cb178)]:
  - @atproto/api@0.14.5
  - @atproto/pds@0.4.101
  - @atproto/ozone@0.1.84
  - @atproto/bsky@0.0.122
  - @atproto/sync@0.1.15

## 0.3.93

### Patch Changes

- Updated dependencies [[`b9cb049d9`](https://github.com/bluesky-social/atproto/commit/b9cb049d940cc706681142ef498238f74e2f539c)]:
  - @atproto/ozone@0.1.83
  - @atproto/api@0.14.4
  - @atproto/pds@0.4.100
  - @atproto/bsky@0.0.121

## 0.3.92

### Patch Changes

- Updated dependencies [[`22af31a89`](https://github.com/bluesky-social/atproto/commit/22af31a898476c5e317aea263af366bddda120d6), [`01874c4be`](https://github.com/bluesky-social/atproto/commit/01874c4be73a41ffb8fe28378f674949aa2c938f)]:
  - @atproto/api@0.14.3
  - @atproto/bsky@0.0.120
  - @atproto/ozone@0.1.82
  - @atproto/pds@0.4.99

## 0.3.91

### Patch Changes

- Updated dependencies [[`7449f8607`](https://github.com/bluesky-social/atproto/commit/7449f8607c1be948a0b55611c21075757c3d7261)]:
  - @atproto/ozone@0.1.81

## 0.3.90

### Patch Changes

- Updated dependencies [[`010f10c6f`](https://github.com/bluesky-social/atproto/commit/010f10c6f212f699ad42c0349a58bbcf2172e3cc), [`a9887f687`](https://github.com/bluesky-social/atproto/commit/a9887f68778c49932d92cfea98aadcfa4d5b62e9)]:
  - @atproto/api@0.14.2
  - @atproto/ozone@0.1.80
  - @atproto/pds@0.4.98
  - @atproto/bsky@0.0.119

## 0.3.89

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.97
  - @atproto/bsky@0.0.118
  - @atproto/ozone@0.1.79

## 0.3.88

### Patch Changes

- Updated dependencies [[`3f58dd0e7`](https://github.com/bluesky-social/atproto/commit/3f58dd0e742cdfed9c3eae0118bc57f539de78f1), [`20e57bacf`](https://github.com/bluesky-social/atproto/commit/20e57bacf9bb2ae8a118eadbfc291f3213b8dc2f), [`ba5bb6e66`](https://github.com/bluesky-social/atproto/commit/ba5bb6e667fb58bbefd332844957de575e102ca3), [`6ea9c961a`](https://github.com/bluesky-social/atproto/commit/6ea9c961af964cd9b0d00b5073c695c5e0b3345a)]:
  - @atproto/bsky@0.0.118
  - @atproto/ozone@0.1.79
  - @atproto/api@0.14.1
  - @atproto/pds@0.4.96

## 0.3.87

### Patch Changes

- Updated dependencies [[`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c), [`c53d943c8`](https://github.com/bluesky-social/atproto/commit/c53d943c8be5b8886254e020970a68c0f745b14c)]:
  - @atproto/api@0.14.0
  - @atproto/ozone@0.1.78
  - @atproto/bsky@0.0.117
  - @atproto/pds@0.4.95
  - @atproto/syntax@0.3.3
  - @atproto/lexicon@0.4.7
  - @atproto/bsync@0.0.14
  - @atproto/sync@0.1.14
  - @atproto/xrpc-server@0.7.11

## 0.3.86

### Patch Changes

- Updated dependencies [[`709a85b0b`](https://github.com/bluesky-social/atproto/commit/709a85b0b633b5483b7161db64b429c746239153)]:
  - @atproto/ozone@0.1.77
  - @atproto/api@0.13.35
  - @atproto/pds@0.4.94
  - @atproto/bsky@0.0.116

## 0.3.85

### Patch Changes

- Updated dependencies [[`dc8a7842e`](https://github.com/bluesky-social/atproto/commit/dc8a7842e67f5f3709e88310d2a60d384453b486), [`636951e47`](https://github.com/bluesky-social/atproto/commit/636951e4728cd52c2e5355eb93b47d7e869b67e9), [`dc8a7842e`](https://github.com/bluesky-social/atproto/commit/dc8a7842e67f5f3709e88310d2a60d384453b486)]:
  - @atproto/api@0.13.34
  - @atproto/bsky@0.0.115
  - @atproto/ozone@0.1.76
  - @atproto/pds@0.4.93

## 0.3.84

### Patch Changes

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Apply new linting rules regarding import order

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update NodeJS engine requirement to >=18.7.0

- Updated dependencies [[`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd), [`8a30e0ed9`](https://github.com/bluesky-social/atproto/commit/8a30e0ed9239cb2037d54fb98e70e8b0cfbc3e39), [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd), [`8a30e0ed9`](https://github.com/bluesky-social/atproto/commit/8a30e0ed9239cb2037d54fb98e70e8b0cfbc3e39), [`53a577fd4`](https://github.com/bluesky-social/atproto/commit/53a577fd4bfb1c7301e14db85b42f4758b053dee), [`87ed907a6`](https://github.com/bluesky-social/atproto/commit/87ed907a6b96b408c02c9af819cec8380a453254)]:
  - @atproto/xrpc-server@0.7.10
  - @atproto/common-web@0.4.0
  - @atproto/identity@0.4.6
  - @atproto/lexicon@0.4.6
  - @atproto/crypto@0.4.4
  - @atproto/syntax@0.3.2
  - @atproto/bsync@0.0.13
  - @atproto/ozone@0.1.75
  - @atproto/bsky@0.0.114
  - @atproto/sync@0.1.13
  - @atproto/api@0.13.33
  - @atproto/pds@0.4.92

## 0.3.83

### Patch Changes

- Updated dependencies [[`4f2841efe`](https://github.com/bluesky-social/atproto/commit/4f2841efeb410e710e0c8da7c9204468f6256a75), [`da7a831a7`](https://github.com/bluesky-social/atproto/commit/da7a831a7318343ba1ee98de3811ba337c043dbd), [`7f52e6735`](https://github.com/bluesky-social/atproto/commit/7f52e67354906c3bf9830d7a2924ab58d6160905), [`8810885b8`](https://github.com/bluesky-social/atproto/commit/8810885b8e7fa0377e6c000c091eec1dd85ed261), [`4f2841efe`](https://github.com/bluesky-social/atproto/commit/4f2841efeb410e710e0c8da7c9204468f6256a75), [`8810885b8`](https://github.com/bluesky-social/atproto/commit/8810885b8e7fa0377e6c000c091eec1dd85ed261), [`4f2841efe`](https://github.com/bluesky-social/atproto/commit/4f2841efeb410e710e0c8da7c9204468f6256a75)]:
  - @atproto/xrpc-server@0.7.9
  - @atproto/ozone@0.1.74
  - @atproto/api@0.13.32
  - @atproto/pds@0.4.91
  - @atproto/bsky@0.0.113
  - @atproto/sync@0.1.12
  - @atproto/bsync@0.0.12
  - @atproto/crypto@0.4.3

## 0.3.82

### Patch Changes

- Updated dependencies [[`8c6c7813a`](https://github.com/bluesky-social/atproto/commit/8c6c7813a9c2110c8fe21acdca8f09554a1983ce)]:
  - @atproto/api@0.13.31
  - @atproto/pds@0.4.90
  - @atproto/bsky@0.0.112
  - @atproto/ozone@0.1.73

## 0.3.81

### Patch Changes

- Updated dependencies [[`1ada2d093`](https://github.com/bluesky-social/atproto/commit/1ada2d093427e45b6d59a16cf146bf5282560c7b), [`e6e6aea38`](https://github.com/bluesky-social/atproto/commit/e6e6aea3814e3d0bb42a537f80d77947e85fa73f), [`c0a75d310`](https://github.com/bluesky-social/atproto/commit/c0a75d310aa92c067799a97d1acc5bd0543114c5)]:
  - @atproto/ozone@0.1.72
  - @atproto/api@0.13.30
  - @atproto/bsky@0.0.111
  - @atproto/pds@0.4.89

## 0.3.80

### Patch Changes

- Updated dependencies [[`1015d9692`](https://github.com/bluesky-social/atproto/commit/1015d96925898149cc60b434561e19730a1bea12)]:
  - @atproto/xrpc-server@0.7.8
  - @atproto/bsky@0.0.110
  - @atproto/ozone@0.1.71
  - @atproto/pds@0.4.88
  - @atproto/sync@0.1.11

## 0.3.79

### Patch Changes

- Updated dependencies [[`50603b4f2`](https://github.com/bluesky-social/atproto/commit/50603b4f2ef08bd618730107ec164a57f27dcca6), [`50603b4f2`](https://github.com/bluesky-social/atproto/commit/50603b4f2ef08bd618730107ec164a57f27dcca6)]:
  - @atproto/ozone@0.1.70
  - @atproto/api@0.13.29
  - @atproto/pds@0.4.87
  - @atproto/bsky@0.0.109

## 0.3.78

### Patch Changes

- Updated dependencies [[`cbf17066f`](https://github.com/bluesky-social/atproto/commit/cbf17066f314fbc7f2e943127ee4a9f589f8bec2)]:
  - @atproto/bsky@0.0.108
  - @atproto/api@0.13.28
  - @atproto/pds@0.4.86
  - @atproto/ozone@0.1.69

## 0.3.77

### Patch Changes

- Updated dependencies [[`0832a377d`](https://github.com/bluesky-social/atproto/commit/0832a377d269584a906d5062ebb5e2e6307f9c61)]:
  - @atproto/xrpc-server@0.7.7
  - @atproto/bsky@0.0.107
  - @atproto/ozone@0.1.68
  - @atproto/pds@0.4.85
  - @atproto/sync@0.1.10

## 0.3.76

### Patch Changes

- [#3344](https://github.com/bluesky-social/atproto/pull/3344) [`48a0e9d60`](https://github.com/bluesky-social/atproto/commit/48a0e9d6060c2dc93899f13f2fc7cc76c04fbcd9) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Properly dispose of unused http responses

- Updated dependencies [[`48a0e9d60`](https://github.com/bluesky-social/atproto/commit/48a0e9d6060c2dc93899f13f2fc7cc76c04fbcd9), [`e277158f7`](https://github.com/bluesky-social/atproto/commit/e277158f70a831b04fde3ec84b3c1eaa6ce82e9d)]:
  - @atproto/ozone@0.1.67
  - @atproto/api@0.13.27
  - @atproto/bsky@0.0.106
  - @atproto/pds@0.4.84

## 0.3.75

### Patch Changes

- Updated dependencies [[`1abfd74ec`](https://github.com/bluesky-social/atproto/commit/1abfd74ec7114e5d8e2411f7a4fa10bdce97e277)]:
  - @atproto/crypto@0.4.3
  - @atproto/bsky@0.0.105
  - @atproto/identity@0.4.5
  - @atproto/ozone@0.1.66
  - @atproto/pds@0.4.83
  - @atproto/xrpc-server@0.7.6
  - @atproto/sync@0.1.9

## 0.3.74

### Patch Changes

- [#3177](https://github.com/bluesky-social/atproto/pull/3177) [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove dependency on Axios

- Updated dependencies [[`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99), [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99), [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99), [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99)]:
  - @atproto/bsky@0.0.104
  - @atproto/common-web@0.3.2
  - @atproto/identity@0.4.4
  - @atproto/ozone@0.1.65
  - @atproto/pds@0.4.82
  - @atproto/api@0.13.26
  - @atproto/lexicon@0.4.5
  - @atproto/sync@0.1.8
  - @atproto/bsync@0.0.11
  - @atproto/crypto@0.4.2
  - @atproto/xrpc-server@0.7.5

## 0.3.73

### Patch Changes

- [#3271](https://github.com/bluesky-social/atproto/pull/3271) [`53621f8e1`](https://github.com/bluesky-social/atproto/commit/53621f8e100a3aa3c1caff10a08d3f4ea919875a) Thanks [@foysalit](https://github.com/foysalit)! - Allow setting policy names with takedown actions and when querying events

- Updated dependencies [[`53621f8e1`](https://github.com/bluesky-social/atproto/commit/53621f8e100a3aa3c1caff10a08d3f4ea919875a)]:
  - @atproto/ozone@0.1.64
  - @atproto/api@0.13.25
  - @atproto/bsky@0.0.103
  - @atproto/pds@0.4.81

## 0.3.72

### Patch Changes

- Updated dependencies [[`d90d999de`](https://github.com/bluesky-social/atproto/commit/d90d999defda01a9b04dbce129e254990062c283), [`6d1ad3783`](https://github.com/bluesky-social/atproto/commit/6d1ad37836f275e03bc115e944a3195b82f3398d)]:
  - @atproto/ozone@0.1.63
  - @atproto/api@0.13.24
  - @atproto/bsky@0.0.102
  - @atproto/pds@0.4.80

## 0.3.71

### Patch Changes

- Updated dependencies [[`6d308b857`](https://github.com/bluesky-social/atproto/commit/6d308b857ba2a514ee3c75ebdef7225e298ed7d7), [`6d308b857`](https://github.com/bluesky-social/atproto/commit/6d308b857ba2a514ee3c75ebdef7225e298ed7d7), [`9ea2cce9a`](https://github.com/bluesky-social/atproto/commit/9ea2cce9a4c0a08994a8cb5abc81dc4bc2221d0c), [`b4674a61a`](https://github.com/bluesky-social/atproto/commit/b4674a61a92ca96f89ac06e705e08c2e6af07e1b)]:
  - @atproto/pds@0.4.79
  - @atproto/api@0.13.23
  - @atproto/ozone@0.1.62
  - @atproto/bsky@0.0.101

## 0.3.70

### Patch Changes

- Updated dependencies [[`f22383cee`](https://github.com/bluesky-social/atproto/commit/f22383cee8feb8b9f761c801ab6e07ad8dc019ed)]:
  - @atproto/api@0.13.22
  - @atproto/bsky@0.0.100
  - @atproto/ozone@0.1.61
  - @atproto/pds@0.4.78

## 0.3.69

### Patch Changes

- [#3266](https://github.com/bluesky-social/atproto/pull/3266) [`638f5a831`](https://github.com/bluesky-social/atproto/commit/638f5a8312136e8666d9390a73cb273459ffe082) Thanks [@rafaelbsky](https://github.com/rafaelbsky)! - Fix avatar path resolution

## 0.3.68

### Patch Changes

- Updated dependencies [[`dced566de`](https://github.com/bluesky-social/atproto/commit/dced566de5079ef4208801db476a7e7416f5e5aa)]:
  - @atproto/api@0.13.21
  - @atproto/bsky@0.0.99
  - @atproto/ozone@0.1.60
  - @atproto/pds@0.4.77

## 0.3.67

### Patch Changes

- Updated dependencies [[`c9848edaf`](https://github.com/bluesky-social/atproto/commit/c9848edaf0947727aa5a60e3c67eecda3f48d46a), [`9fd65ba0f`](https://github.com/bluesky-social/atproto/commit/9fd65ba0fa4caca59fd0e6156145e4c2618e3a95), [`207728d2b`](https://github.com/bluesky-social/atproto/commit/207728d2b3b819af297ecb90e6373eb7721cbe34), [`0bec389a1`](https://github.com/bluesky-social/atproto/commit/0bec389a1c53adbcfab7b877df9b291d44d8ea33)]:
  - @atproto/pds@0.4.76
  - @atproto/lexicon@0.4.4
  - @atproto/ozone@0.1.59
  - @atproto/bsky@0.0.98
  - @atproto/api@0.13.20
  - @atproto/sync@0.1.7
  - @atproto/bsync@0.0.10
  - @atproto/crypto@0.4.2
  - @atproto/xrpc-server@0.7.4

## 0.3.66

### Patch Changes

- Updated dependencies [[`ed2236220`](https://github.com/bluesky-social/atproto/commit/ed2236220900ab9a6132c525289cfdd959733a42)]:
  - @atproto/ozone@0.1.58
  - @atproto/api@0.13.19
  - @atproto/pds@0.4.75
  - @atproto/bsky@0.0.97

## 0.3.65

### Patch Changes

- Updated dependencies [[`1e367cba2`](https://github.com/bluesky-social/atproto/commit/1e367cba2bd1ff5560c2ec5c2a5d348cd9342b65), [`5ddd51235`](https://github.com/bluesky-social/atproto/commit/5ddd51235c7e064bddcad2dd218df05d144d18d3), [`1e367cba2`](https://github.com/bluesky-social/atproto/commit/1e367cba2bd1ff5560c2ec5c2a5d348cd9342b65)]:
  - @atproto/pds@0.4.74
  - @atproto/bsky@0.0.96
  - @atproto/ozone@0.1.57

## 0.3.64

### Patch Changes

- Updated dependencies [[`a3ce23c4c`](https://github.com/bluesky-social/atproto/commit/a3ce23c4ccf4f40998b9d1f5731e5c905390aedc)]:
  - @atproto/ozone@0.1.57
  - @atproto/bsky@0.0.96
  - @atproto/api@0.13.18
  - @atproto/pds@0.4.73

## 0.3.63

### Patch Changes

- Updated dependencies [[`a4b528e5f`](https://github.com/bluesky-social/atproto/commit/a4b528e5f51c8bfca56b293b0059b88d138ec421), [`2e7aa211d`](https://github.com/bluesky-social/atproto/commit/2e7aa211d2cbc629899c7f87f1713b13b932750b), [`90399c859`](https://github.com/bluesky-social/atproto/commit/90399c85955301babc689c293bd3e7e1a94505a3)]:
  - @atproto/api@0.13.17
  - @atproto/pds@0.4.72
  - @atproto/bsky@0.0.95
  - @atproto/ozone@0.1.56

## 0.3.62

### Patch Changes

- Updated dependencies [[`24423fc2d`](https://github.com/bluesky-social/atproto/commit/24423fc2dd394c99a29dbe4419b356090ef19546), [`bac9be2d3`](https://github.com/bluesky-social/atproto/commit/bac9be2d3ec904d1f984a871f43cf89aca17289d), [`48d08a469`](https://github.com/bluesky-social/atproto/commit/48d08a469f75837e3b7e879d286d12780440b8b8), [`bac9be2d3`](https://github.com/bluesky-social/atproto/commit/bac9be2d3ec904d1f984a871f43cf89aca17289d), [`bac9be2d3`](https://github.com/bluesky-social/atproto/commit/bac9be2d3ec904d1f984a871f43cf89aca17289d), [`561431fe4`](https://github.com/bluesky-social/atproto/commit/561431fe4897e81767dc768e9a31020d09bf86ff)]:
  - @atproto/pds@0.4.71
  - @atproto/syntax@0.3.1
  - @atproto/ozone@0.1.55
  - @atproto/api@0.13.16
  - @atproto/lexicon@0.4.3
  - @atproto/bsky@0.0.94
  - @atproto/bsync@0.0.9
  - @atproto/sync@0.1.6
  - @atproto/xrpc-server@0.7.3

## 0.3.61

### Patch Changes

- Updated dependencies [[`d6f33b474`](https://github.com/bluesky-social/atproto/commit/d6f33b4742e0b94722a993efc7d18833d9416bb6), [`b6eeb81c6`](https://github.com/bluesky-social/atproto/commit/b6eeb81c6d454b5ae91b05a21fc1820274c1b429), [`9e18ab6a3`](https://github.com/bluesky-social/atproto/commit/9e18ab6a35f47e0a9cee76221bfa0817c8a624a1), [`1982693e3`](https://github.com/bluesky-social/atproto/commit/1982693e3ea1fef4db76ac9aca3db8dc5ebf3fe0), [`1982693e3`](https://github.com/bluesky-social/atproto/commit/1982693e3ea1fef4db76ac9aca3db8dc5ebf3fe0), [`9ffeb5216`](https://github.com/bluesky-social/atproto/commit/9ffeb5216ab29919a2c1f3cc18af26c21a077d4a), [`1982693e3`](https://github.com/bluesky-social/atproto/commit/1982693e3ea1fef4db76ac9aca3db8dc5ebf3fe0), [`839202a3d`](https://github.com/bluesky-social/atproto/commit/839202a3d2b01de25de900cec7540019545798c6), [`e680d55ca`](https://github.com/bluesky-social/atproto/commit/e680d55ca2d7f6b213e2a8693eba6be39163ba41), [`c4b5e5395`](https://github.com/bluesky-social/atproto/commit/c4b5e53957463c37dd16fdd1b897d4ab02ab8e84), [`9ffeb5216`](https://github.com/bluesky-social/atproto/commit/9ffeb5216ab29919a2c1f3cc18af26c21a077d4a)]:
  - @atproto/ozone@0.1.54
  - @atproto/api@0.13.15
  - @atproto/pds@0.4.70
  - @atproto/crypto@0.4.2
  - @atproto/xrpc-server@0.7.2
  - @atproto/bsky@0.0.93
  - @atproto/identity@0.4.3
  - @atproto/sync@0.1.5

## 0.3.60

### Patch Changes

- Updated dependencies [[`209238769`](https://github.com/bluesky-social/atproto/commit/209238769c0bf38bf04f7fa9621eeb176b5c0ed8), [`73f40e63a`](https://github.com/bluesky-social/atproto/commit/73f40e63abe3283efc0a27eef781c00b497caad1)]:
  - @atproto/bsky@0.0.92
  - @atproto/api@0.13.14
  - @atproto/pds@0.4.69
  - @atproto/ozone@0.1.53

## 0.3.59

### Patch Changes

- Updated dependencies [[`19e36afb2`](https://github.com/bluesky-social/atproto/commit/19e36afb2c13dbc7b1033eb3cab5e7fc6f496fdc)]:
  - @atproto/ozone@0.1.52
  - @atproto/api@0.13.13
  - @atproto/bsky@0.0.91
  - @atproto/pds@0.4.68

## 0.3.58

### Patch Changes

- Updated dependencies [[`c1b0e176a`](https://github.com/bluesky-social/atproto/commit/c1b0e176adbc5108bff49d74fbae18de60e86732)]:
  - @atproto/pds@0.4.67
  - @atproto/bsky@0.0.90
  - @atproto/ozone@0.1.51

## 0.3.57

### Patch Changes

- Updated dependencies [[`9d40ccbb6`](https://github.com/bluesky-social/atproto/commit/9d40ccbb69103fae9aae7e3cec31e9b3116f3ba2), [`d605577c2`](https://github.com/bluesky-social/atproto/commit/d605577c25d3e69c7cc0a1e858a4f009d1ea3096)]:
  - @atproto/pds@0.4.66
  - @atproto/sync@0.1.4
  - @atproto/bsky@0.0.90
  - @atproto/ozone@0.1.51

## 0.3.56

### Patch Changes

- Updated dependencies [[`22d039a22`](https://github.com/bluesky-social/atproto/commit/22d039a229e3ef08a793e1c98b473b1b8e18ac5e)]:
  - @atproto/ozone@0.1.51
  - @atproto/api@0.13.12
  - @atproto/bsky@0.0.89
  - @atproto/pds@0.4.65

## 0.3.55

### Patch Changes

- Updated dependencies [[`72549f442`](https://github.com/bluesky-social/atproto/commit/72549f442223c0c74594e111a9793e39b0c5ea2d), [`08ed0a5a9`](https://github.com/bluesky-social/atproto/commit/08ed0a5a916685b2aaea783706e6d6287a2aa287), [`08ed0a5a9`](https://github.com/bluesky-social/atproto/commit/08ed0a5a916685b2aaea783706e6d6287a2aa287)]:
  - @atproto/bsky@0.0.88
  - @atproto/ozone@0.1.50
  - @atproto/pds@0.4.64

## 0.3.54

### Patch Changes

- Updated dependencies [[`a0531ce42`](https://github.com/bluesky-social/atproto/commit/a0531ce429f5139cb0e2cc19aa9b338599947e44)]:
  - @atproto/api@0.13.11
  - @atproto/bsky@0.0.87
  - @atproto/ozone@0.1.49
  - @atproto/pds@0.4.63

## 0.3.53

### Patch Changes

- Updated dependencies [[`df14df522`](https://github.com/bluesky-social/atproto/commit/df14df522bb7986e56ee1f6a0f5d862e1ea6f4d5)]:
  - @atproto/ozone@0.1.48
  - @atproto/api@0.13.10
  - @atproto/bsky@0.0.86
  - @atproto/pds@0.4.62

## 0.3.52

### Patch Changes

- Updated dependencies [[`4098d9890`](https://github.com/bluesky-social/atproto/commit/4098d9890173f4d6c6512f2d8994eebbf12b5e13), [`a2bad977a`](https://github.com/bluesky-social/atproto/commit/a2bad977a8d941b4075ea3ffee3d6f7a0c0f467c)]:
  - @atproto/pds@0.4.61
  - @atproto/ozone@0.1.47
  - @atproto/api@0.13.9
  - @atproto/bsky@0.0.85
  - @atproto/bsync@0.0.8
  - @atproto/crypto@0.4.1
  - @atproto/sync@0.1.3
  - @atproto/xrpc-server@0.7.1

## 0.3.51

### Patch Changes

- Updated dependencies [[`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`2676206e4`](https://github.com/bluesky-social/atproto/commit/2676206e422233fefbf2d9d182e8d462f0957c93), [`922b94ce3`](https://github.com/bluesky-social/atproto/commit/922b94ce379d861faaa5cf8448b7a44f04e474d3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`eb20ff64a`](https://github.com/bluesky-social/atproto/commit/eb20ff64a2d8e3061c652e1e247bf9b0fe3c41a6), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`87a1f2426`](https://github.com/bluesky-social/atproto/commit/87a1f24262e0e644b6cf31cc7a0446d9127ffa94), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a06634ae5`](https://github.com/bluesky-social/atproto/commit/a06634ae576217d53ef7ea7f8cbfa9faa8662634), [`b298bfd28`](https://github.com/bluesky-social/atproto/commit/b298bfd280c5de8b38b843fd852e6d2739a776d8), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3)]:
  - @atproto/common-web@0.3.1
  - @atproto/api@0.13.8
  - @atproto/pds@0.4.60
  - @atproto/xrpc-server@0.7.0
  - @atproto/lexicon@0.4.2
  - @atproto/bsky@0.0.84
  - @atproto/ozone@0.1.46
  - @atproto/identity@0.4.2
  - @atproto/sync@0.1.2
  - @atproto/bsync@0.0.7
  - @atproto/crypto@0.4.1

## 0.3.50

### Patch Changes

- Updated dependencies [[`e6bd5aecc`](https://github.com/bluesky-social/atproto/commit/e6bd5aecce7954d60e5fb263297e697ab7aab98e), [`98711a147`](https://github.com/bluesky-social/atproto/commit/98711a147a8674337f605c6368f39fc10c2fae93), [`33aa0c722`](https://github.com/bluesky-social/atproto/commit/33aa0c722226a18215af0ae1833c7c552fc7aaa7)]:
  - @atproto/api@0.13.7
  - @atproto/ozone@0.1.45
  - @atproto/xrpc-server@0.6.4
  - @atproto/bsky@0.0.83
  - @atproto/pds@0.4.59
  - @atproto/bsync@0.0.6
  - @atproto/crypto@0.4.1
  - @atproto/sync@0.1.1

## 0.3.49

### Patch Changes

- Updated dependencies [[`b15dec2f4`](https://github.com/bluesky-social/atproto/commit/b15dec2f4feb25ac91b169c83ccff1adbb5a9442), [`642c7ae96`](https://github.com/bluesky-social/atproto/commit/642c7ae968b0dd2bfb448aa6eba0c1fd9312d909)]:
  - @atproto/sync@0.1.0
  - @atproto/ozone@0.1.44
  - @atproto/bsky@0.0.82
  - @atproto/pds@0.4.58

## 0.3.48

### Patch Changes

- Updated dependencies [[`325859b8b`](https://github.com/bluesky-social/atproto/commit/325859b8bff8dcfdd1eb8cabd51bffedb03aad87), [`e4d41d66f`](https://github.com/bluesky-social/atproto/commit/e4d41d66fa4757a696363f39903562458967b63d)]:
  - @atproto/ozone@0.1.43
  - @atproto/api@0.13.6
  - @atproto/bsky@0.0.81
  - @atproto/pds@0.4.57

## 0.3.47

### Patch Changes

- Updated dependencies [[`80ada8f47`](https://github.com/bluesky-social/atproto/commit/80ada8f47628f55f3074cd16a52857e98d117e14)]:
  - @atproto/bsky@0.0.80
  - @atproto/api@0.13.5
  - @atproto/pds@0.4.56
  - @atproto/ozone@0.1.42

## 0.3.46

### Patch Changes

- Updated dependencies []:
  - @atproto/pds@0.4.55
  - @atproto/bsky@0.0.79
  - @atproto/ozone@0.1.41

## 0.3.45

### Patch Changes

- Updated dependencies [[`ebb318325`](https://github.com/bluesky-social/atproto/commit/ebb318325b6e80c4ea1a93a617569da2698afe31), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`ebb318325`](https://github.com/bluesky-social/atproto/commit/ebb318325b6e80c4ea1a93a617569da2698afe31), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7), [`ebb318325`](https://github.com/bluesky-social/atproto/commit/ebb318325b6e80c4ea1a93a617569da2698afe31), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`bbca17bc5`](https://github.com/bluesky-social/atproto/commit/bbca17bc5388e0b2af26fb107347c8ab507ee42f), [`a8e1f9000`](https://github.com/bluesky-social/atproto/commit/a8e1f9000d9617c4df9d9f0e74ae0e0b73fcfd66), [`ebb318325`](https://github.com/bluesky-social/atproto/commit/ebb318325b6e80c4ea1a93a617569da2698afe31), [`d9ffa3c46`](https://github.com/bluesky-social/atproto/commit/d9ffa3c460924010d7002b616cb7a0c66111cc6c), [`dee817b6e`](https://github.com/bluesky-social/atproto/commit/dee817b6e0fc02351d51ce310b5e65239b7c5ed7)]:
  - @atproto/xrpc-server@0.6.3
  - @atproto/pds@0.4.54
  - @atproto/api@0.13.4
  - @atproto/bsky@0.0.79
  - @atproto/crypto@0.4.1
  - @atproto/ozone@0.1.41
  - @atproto/identity@0.4.1

## 0.3.44

### Patch Changes

- Updated dependencies [[`4ab248354`](https://github.com/bluesky-social/atproto/commit/4ab2483547d5dabfba88ed4419a4f374bbd7cae7)]:
  - @atproto/bsky@0.0.78
  - @atproto/api@0.13.3
  - @atproto/pds@0.4.53
  - @atproto/ozone@0.1.40

## 0.3.43

### Patch Changes

- Updated dependencies [[`2a0c088cc`](https://github.com/bluesky-social/atproto/commit/2a0c088cc5d502ca70da9612a261186aa2f2e1fb), [`aba664fbd`](https://github.com/bluesky-social/atproto/commit/aba664fbdfbaddba321e96db2478e0bc8fc72d27)]:
  - @atproto/bsky@0.0.77
  - @atproto/api@0.13.2
  - @atproto/pds@0.4.52
  - @atproto/ozone@0.1.39

## 0.3.42

### Patch Changes

- Updated dependencies [[`f9a2f3ed1`](https://github.com/bluesky-social/atproto/commit/f9a2f3ed172ae1a8dc1cca0e893e13eac2e4955d)]:
  - @atproto/pds@0.4.51
  - @atproto/bsky@0.0.76
  - @atproto/ozone@0.1.38

## 0.3.41

### Patch Changes

- Updated dependencies [[`acbacbbd5`](https://github.com/bluesky-social/atproto/commit/acbacbbd5621473b14ee7a6a3132f675806d23b1), [`acbacbbd5`](https://github.com/bluesky-social/atproto/commit/acbacbbd5621473b14ee7a6a3132f675806d23b1), [`50c0ec176`](https://github.com/bluesky-social/atproto/commit/50c0ec176c223c90e7c86e1e0c059455fecfa9ae), [`50c0ec176`](https://github.com/bluesky-social/atproto/commit/50c0ec176c223c90e7c86e1e0c059455fecfa9ae), [`50c0ec176`](https://github.com/bluesky-social/atproto/commit/50c0ec176c223c90e7c86e1e0c059455fecfa9ae), [`50c0ec176`](https://github.com/bluesky-social/atproto/commit/50c0ec176c223c90e7c86e1e0c059455fecfa9ae)]:
  - @atproto/xrpc-server@0.6.2
  - @atproto/pds@0.4.50
  - @atproto/ozone@0.1.38
  - @atproto/bsky@0.0.76

## 0.3.40

### Patch Changes

- Updated dependencies [[`22af354a5`](https://github.com/bluesky-social/atproto/commit/22af354a5db595d7cbc0e65f02601de3565337e1)]:
  - @atproto/api@0.13.1
  - @atproto/bsky@0.0.75
  - @atproto/ozone@0.1.37
  - @atproto/pds@0.4.49

## 0.3.39

### Patch Changes

- Updated dependencies [[`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd), [`2bdf75d7a`](https://github.com/bluesky-social/atproto/commit/2bdf75d7a63924c10e7a311f16cb447d595b933e), [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd), [`b934b396b`](https://github.com/bluesky-social/atproto/commit/b934b396b13ba32bf2bf7e75ecdf6871e5f310dd)]:
  - @atproto/lexicon@0.4.1
  - @atproto/api@0.13.0
  - @atproto/bsky@0.0.74
  - @atproto/ozone@0.1.36
  - @atproto/pds@0.4.48
  - @atproto/xrpc-server@0.6.1

## 0.3.38

### Patch Changes

- Updated dependencies [[`269cbc87c`](https://github.com/bluesky-social/atproto/commit/269cbc87c5ec9d65d1d479269ac5e91dffbb186c)]:
  - @atproto/pds@0.4.47
  - @atproto/bsky@0.0.73
  - @atproto/ozone@0.1.35

## 0.3.37

### Patch Changes

- Updated dependencies [[`dc471da26`](https://github.com/bluesky-social/atproto/commit/dc471da267955d0962a8affaf983df60d962d97c), [`dc471da26`](https://github.com/bluesky-social/atproto/commit/dc471da267955d0962a8affaf983df60d962d97c)]:
  - @atproto/api@0.12.29
  - @atproto/xrpc-server@0.6.0
  - @atproto/pds@0.4.46
  - @atproto/bsky@0.0.73
  - @atproto/ozone@0.1.35

## 0.3.36

### Patch Changes

- Updated dependencies [[`951a3df15`](https://github.com/bluesky-social/atproto/commit/951a3df15aa9c1f5b0a2b66cfb0e2eaf6198fe41)]:
  - @atproto/ozone@0.1.34
  - @atproto/bsky@0.0.72
  - @atproto/api@0.12.28
  - @atproto/pds@0.4.45

## 0.3.35

### Patch Changes

- Updated dependencies [[`ff803fd2b`](https://github.com/bluesky-social/atproto/commit/ff803fd2bfad92eec5f88ee9b347c174731ef4ec)]:
  - @atproto/ozone@0.1.33
  - @atproto/bsky@0.0.71
  - @atproto/api@0.12.27
  - @atproto/pds@0.4.44

## 0.3.34

### Patch Changes

- Updated dependencies [[`77c5306d2`](https://github.com/bluesky-social/atproto/commit/77c5306d2a40d7edd20def73163b8f93f3a30ee7)]:
  - @atproto/ozone@0.1.32
  - @atproto/bsky@0.0.70
  - @atproto/api@0.12.26
  - @atproto/pds@0.4.43

## 0.3.33

### Patch Changes

- Updated dependencies [[`12dcdb668`](https://github.com/bluesky-social/atproto/commit/12dcdb668c8ec0f8a89689c326ab3e9dbc6d2f3c), [`76c91f832`](https://github.com/bluesky-social/atproto/commit/76c91f8325363c95e25349e8e236aa2f70e63d5b)]:
  - @atproto/api@0.12.25
  - @atproto/bsync@0.0.5
  - @atproto/bsky@0.0.69
  - @atproto/ozone@0.1.31
  - @atproto/pds@0.4.42

## 0.3.32

### Patch Changes

- [#2633](https://github.com/bluesky-social/atproto/pull/2633) [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Adapt to changes from @atproto/oauth-provider

- Updated dependencies [[`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10), [`acc9093d2`](https://github.com/bluesky-social/atproto/commit/acc9093d2845eba02b68fb2f9db33e4f1b59bb10)]:
  - @atproto/pds@0.4.41
  - @atproto/ozone@0.1.30
  - @atproto/bsync@0.0.4
  - @atproto/bsky@0.0.68
  - @atproto/crypto@0.4.0
  - @atproto/xrpc-server@0.5.3

## 0.3.31

### Patch Changes

- Updated dependencies [[`ed5810179`](https://github.com/bluesky-social/atproto/commit/ed5810179006f254f2035fe1f0e3c4798080cfe0), [`0529bec99`](https://github.com/bluesky-social/atproto/commit/0529bec99183439829a3553f45ac7203763144c3), [`2f40203fb`](https://github.com/bluesky-social/atproto/commit/2f40203fb453934aaf5d353b680d89b8a1febd0f)]:
  - @atproto/api@0.12.24
  - @atproto/ozone@0.1.29
  - @atproto/bsky@0.0.67
  - @atproto/pds@0.4.40

## 0.3.30

### Patch Changes

- Updated dependencies [[`bc861a2c2`](https://github.com/bluesky-social/atproto/commit/bc861a2c25b4151fb7e070dc20d5e1e07da21863)]:
  - @atproto/ozone@0.1.28
  - @atproto/bsky@0.0.66
  - @atproto/api@0.12.23
  - @atproto/pds@0.4.39

## 0.3.29

### Patch Changes

- [#2553](https://github.com/bluesky-social/atproto/pull/2553) [`af7d3912a`](https://github.com/bluesky-social/atproto/commit/af7d3912a3b304a752ed72947eaa8cf28b35ec02) Thanks [@devinivy](https://github.com/devinivy)! - Support for starter packs (app.bsky.graph.starterpack)

- Updated dependencies [[`af7d3912a`](https://github.com/bluesky-social/atproto/commit/af7d3912a3b304a752ed72947eaa8cf28b35ec02), [`615a96ddc`](https://github.com/bluesky-social/atproto/commit/615a96ddc2965251cfab060dfc43fc1a51ef4bff)]:
  - @atproto/ozone@0.1.27
  - @atproto/bsky@0.0.65
  - @atproto/api@0.12.22
  - @atproto/pds@0.4.38
  - @atproto/xrpc-server@0.5.2

## 0.3.28

### Patch Changes

- [#2460](https://github.com/bluesky-social/atproto/pull/2460) [`3ad051996`](https://github.com/bluesky-social/atproto/commit/3ad0519961e2437aa4870bf1358e6c275dcdee24) Thanks [@foysalit](https://github.com/foysalit)! - Add DB backed team member management for ozone

- Updated dependencies [[`3ad051996`](https://github.com/bluesky-social/atproto/commit/3ad0519961e2437aa4870bf1358e6c275dcdee24)]:
  - @atproto/ozone@0.1.26
  - @atproto/api@0.12.21
  - @atproto/pds@0.4.37
  - @atproto/bsky@0.0.64

## 0.3.27

### Patch Changes

- Updated dependencies [[`ea0f10b5d`](https://github.com/bluesky-social/atproto/commit/ea0f10b5d0d334eb587032c54d5ace9ea811cf26)]:
  - @atproto/api@0.12.20
  - @atproto/bsky@0.0.63
  - @atproto/ozone@0.1.25
  - @atproto/pds@0.4.36

## 0.3.26

### Patch Changes

- Updated dependencies [[`a8d6c1123`](https://github.com/bluesky-social/atproto/commit/a8d6c112359f5c4c0cfbe2df63443ed275f2a646)]:
  - @atproto/pds@0.4.35
  - @atproto/bsky@0.0.62
  - @atproto/ozone@0.1.24

## 0.3.25

### Patch Changes

- Updated dependencies [[`7c1973841`](https://github.com/bluesky-social/atproto/commit/7c1973841dab416ae19435d37853aeea1f579d39)]:
  - @atproto/api@0.12.19
  - @atproto/bsky@0.0.62
  - @atproto/ozone@0.1.24
  - @atproto/pds@0.4.34

## 0.3.24

### Patch Changes

- Updated dependencies [[`58abcbd8b`](https://github.com/bluesky-social/atproto/commit/58abcbd8b6e42a1f66bda6acc3ee6a2c0894e546)]:
  - @atproto/api@0.12.18
  - @atproto/bsky@0.0.61
  - @atproto/ozone@0.1.23
  - @atproto/pds@0.4.33

## 0.3.23

### Patch Changes

- Updated dependencies [[`2b21b5be2`](https://github.com/bluesky-social/atproto/commit/2b21b5be293d32c5eb5ae971c39703bc7d2224fd), [`d8e2fefa9`](https://github.com/bluesky-social/atproto/commit/d8e2fefa98581edb3837e567657aa41a1cdb21f6)]:
  - @atproto/ozone@0.1.22
  - @atproto/bsky@0.0.60
  - @atproto/api@0.12.17
  - @atproto/pds@0.4.32

## 0.3.22

### Patch Changes

- [#2539](https://github.com/bluesky-social/atproto/pull/2539) [`9495af23b`](https://github.com/bluesky-social/atproto/commit/9495af23bdb328cfc71182ac80e6eb61863d7a46) Thanks [@dholms](https://github.com/dholms)! - Allow updating deactivation state through admin.updateSubjectStatus

- Updated dependencies [[`9495af23b`](https://github.com/bluesky-social/atproto/commit/9495af23bdb328cfc71182ac80e6eb61863d7a46)]:
  - @atproto/api@0.12.16
  - @atproto/pds@0.4.31
  - @atproto/bsky@0.0.59
  - @atproto/ozone@0.1.21

## 0.3.21

### Patch Changes

- Updated dependencies [[`255d5ea1f`](https://github.com/bluesky-social/atproto/commit/255d5ea1f06726547cdbe59c83bd18f2d4746912)]:
  - @atproto/api@0.12.15
  - @atproto/pds@0.4.30
  - @atproto/bsky@0.0.58
  - @atproto/ozone@0.1.20

## 0.3.20

### Patch Changes

- Updated dependencies [[`c4af6a409`](https://github.com/bluesky-social/atproto/commit/c4af6a409ea2171c3cf1d0e7c8ed496794a3f049)]:
  - @atproto/api@0.12.14
  - @atproto/bsky@0.0.57
  - @atproto/ozone@0.1.19
  - @atproto/pds@0.4.29

## 0.3.19

### Patch Changes

- Updated dependencies [[`53551be6c`](https://github.com/bluesky-social/atproto/commit/53551be6cf092a9b4d2e132788b94ac0d4ffcecc)]:
  - @atproto/ozone@0.1.18
  - @atproto/bsky@0.0.56
  - @atproto/pds@0.4.28

## 0.3.18

### Patch Changes

- Updated dependencies [[`1d4ab5d04`](https://github.com/bluesky-social/atproto/commit/1d4ab5d046aac4539658ee6d7e61882c54d5beb9), [`1d4ab5d04`](https://github.com/bluesky-social/atproto/commit/1d4ab5d046aac4539658ee6d7e61882c54d5beb9)]:
  - @atproto/pds@0.4.27
  - @atproto/api@0.12.13
  - @atproto/bsky@0.0.55
  - @atproto/ozone@0.1.17

## 0.3.17

### Patch Changes

- Updated dependencies [[`0cc5ef70f`](https://github.com/bluesky-social/atproto/commit/0cc5ef70f4e5a8e24983051d5f5ad8ee27be8684)]:
  - @atproto/pds@0.4.26
  - @atproto/bsky@0.0.54
  - @atproto/ozone@0.1.16

## 0.3.16

### Patch Changes

- Updated dependencies [[`0e8acb9fb`](https://github.com/bluesky-social/atproto/commit/0e8acb9fbaf3edcebd8e4f8fe4a381ede0206895)]:
  - @atproto/pds@0.4.25
  - @atproto/bsky@0.0.54
  - @atproto/ozone@0.1.16

## 0.3.15

### Patch Changes

- Updated dependencies [[`cf25a60e2`](https://github.com/bluesky-social/atproto/commit/cf25a60e25b7531a359f0849729209a55193f7d6), [`1f560f021`](https://github.com/bluesky-social/atproto/commit/1f560f021c07eb9e8d76577e67fd2d7ac39cdee4)]:
  - @atproto/pds@0.4.24
  - @atproto/api@0.12.12
  - @atproto/ozone@0.1.16
  - @atproto/bsky@0.0.54

## 0.3.14

### Patch Changes

- Updated dependencies [[`06d2328ee`](https://github.com/bluesky-social/atproto/commit/06d2328eeb8d706018dbdf7cc7b9862dd65b96cb)]:
  - @atproto/api@0.12.11
  - @atproto/bsky@0.0.53
  - @atproto/ozone@0.1.15
  - @atproto/pds@0.4.23

## 0.3.13

### Patch Changes

- Updated dependencies [[`d32f7215f`](https://github.com/bluesky-social/atproto/commit/d32f7215f69bc87f50890d9cfdb09840c2fbaa41)]:
  - @atproto/api@0.12.10
  - @atproto/pds@0.4.22
  - @atproto/bsky@0.0.52
  - @atproto/ozone@0.1.14

## 0.3.12

### Patch Changes

- Updated dependencies [[`f36585013`](https://github.com/bluesky-social/atproto/commit/f365850139ffb2b5e63facfd95eedf0b87d01ee7)]:
  - @atproto/pds@0.4.21
  - @atproto/bsky@0.0.51
  - @atproto/ozone@0.1.13

## 0.3.11

### Patch Changes

- Updated dependencies [[`f83b4c8ca`](https://github.com/bluesky-social/atproto/commit/f83b4c8cad01cebc1b67caa6c7ebe45f07b2f318)]:
  - @atproto/api@0.12.9
  - @atproto/bsky@0.0.51
  - @atproto/ozone@0.1.13
  - @atproto/pds@0.4.20

## 0.3.10

### Patch Changes

- Updated dependencies [[`58f719cc1`](https://github.com/bluesky-social/atproto/commit/58f719cc1c8d0ebd5ad7cf11221372b671cd7857)]:
  - @atproto/api@0.12.8
  - @atproto/bsky@0.0.50
  - @atproto/ozone@0.1.12
  - @atproto/pds@0.4.19

## 0.3.9

### Patch Changes

- Updated dependencies [[`58551bbe0`](https://github.com/bluesky-social/atproto/commit/58551bbe0595462c44fc3b6ab5b83e520f141933)]:
  - @atproto/ozone@0.1.11
  - @atproto/api@0.12.7
  - @atproto/pds@0.4.18
  - @atproto/bsky@0.0.49

## 0.3.8

### Patch Changes

- Updated dependencies [[`b9b7c5821`](https://github.com/bluesky-social/atproto/commit/b9b7c582199d57d2fe0af8af5c8c411ed34f5b9d)]:
  - @atproto/api@0.12.6
  - @atproto/bsky@0.0.48
  - @atproto/ozone@0.1.10
  - @atproto/pds@0.4.17

## 0.3.7

### Patch Changes

- Updated dependencies [[`3424a1770`](https://github.com/bluesky-social/atproto/commit/3424a17703891f5678ec76ef97e696afb3288b22)]:
  - @atproto/api@0.12.5
  - @atproto/bsky@0.0.47
  - @atproto/ozone@0.1.9
  - @atproto/pds@0.4.16

## 0.3.6

### Patch Changes

- Updated dependencies [[`93a4a4df9`](https://github.com/bluesky-social/atproto/commit/93a4a4df9ce38f89a5d05e300d247b85fb007e05)]:
  - @atproto/api@0.12.4
  - @atproto/pds@0.4.15
  - @atproto/bsky@0.0.46
  - @atproto/ozone@0.1.8

## 0.3.5

### Patch Changes

- Updated dependencies [[`0edef0ec0`](https://github.com/bluesky-social/atproto/commit/0edef0ec01403fd6097a4d2875b68313f2f1261f), [`c6d758b8b`](https://github.com/bluesky-social/atproto/commit/c6d758b8b63f4ef50b2ab9afc62164e92a53e7f0)]:
  - @atproto/api@0.12.3
  - @atproto/bsky@0.0.45
  - @atproto/ozone@0.1.7
  - @atproto/pds@0.4.14

## 0.3.4

### Patch Changes

- Updated dependencies [[`cd4fcc709`](https://github.com/bluesky-social/atproto/commit/cd4fcc709fe8d725a4af769ce21f53711fe5622a)]:
  - @atproto/xrpc-server@0.5.1
  - @atproto/bsky@0.0.44
  - @atproto/ozone@0.1.6
  - @atproto/pds@0.4.13

## 0.3.3

### Patch Changes

- Updated dependencies [[`d77ac35d4`](https://github.com/bluesky-social/atproto/commit/d77ac35d484925d90169e6a1047cddfbe90923bc)]:
  - @atproto/pds@0.4.12
  - @atproto/bsky@0.0.43
  - @atproto/ozone@0.1.5

## 0.3.2

### Patch Changes

- Updated dependencies [[`abc6f82da`](https://github.com/bluesky-social/atproto/commit/abc6f82da38abef2b1bbe8d9e41a0534a5418c9e)]:
  - @atproto/api@0.12.2
  - @atproto/bsky@0.0.43
  - @atproto/ozone@0.1.5
  - @atproto/pds@0.4.11

## 0.3.1

### Patch Changes

- [#2342](https://github.com/bluesky-social/atproto/pull/2342) [`eb7668c07`](https://github.com/bluesky-social/atproto/commit/eb7668c07d44f4b42ea2cc28143c64f4ba3312f5) Thanks [@estrattonbailey](https://github.com/estrattonbailey)! - Adds the `associated` property to `profile` and `profile-basic` views, bringing them in line with `profile-detailed` views.

- Updated dependencies [[`eb7668c07`](https://github.com/bluesky-social/atproto/commit/eb7668c07d44f4b42ea2cc28143c64f4ba3312f5)]:
  - @atproto/ozone@0.1.4
  - @atproto/bsky@0.0.42
  - @atproto/api@0.12.1
  - @atproto/pds@0.4.10

## 0.3.0

### Minor Changes

- [#2169](https://github.com/bluesky-social/atproto/pull/2169) [`f689bd51a`](https://github.com/bluesky-social/atproto/commit/f689bd51a2f4e02d4eca40eb2568a1fcb95494e9) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Build system rework, stop bundling dependencies.

### Patch Changes

- Updated dependencies [[`f689bd51a`](https://github.com/bluesky-social/atproto/commit/f689bd51a2f4e02d4eca40eb2568a1fcb95494e9), [`36f2e966c`](https://github.com/bluesky-social/atproto/commit/36f2e966cba6cc90ba4320520da5c7381cfb8086)]:
  - @atproto/xrpc-server@0.5.0
  - @atproto/common-web@0.3.0
  - @atproto/identity@0.4.0
  - @atproto/lexicon@0.4.0
  - @atproto/crypto@0.4.0
  - @atproto/syntax@0.3.0
  - @atproto/api@0.12.0
  - @atproto/bsync@0.0.3
  - @atproto/ozone@0.1.3
  - @atproto/bsky@0.0.41
  - @atproto/pds@0.4.9

## 0.2.41

### Patch Changes

- Updated dependencies [[`7dd9941b7`](https://github.com/bluesky-social/atproto/commit/7dd9941b73dbbd82601740e021cc87d765af60ca)]:
  - @atproto/api@0.11.2
  - @atproto/bsky@0.0.40
  - @atproto/ozone@0.1.2
  - @atproto/pds@0.4.8

## 0.2.40

### Patch Changes

- Updated dependencies [[`b95c3955d`](https://github.com/bluesky-social/atproto/commit/b95c3955d0b8263a44a3d2a46b35b1831d9e504a)]:
  - @atproto/ozone@0.1.1
  - @atproto/api@0.11.1
  - @atproto/bsky@0.0.39
  - @atproto/pds@0.4.7

## 0.2.39

### Patch Changes

- Updated dependencies [[`971d3e4c2`](https://github.com/bluesky-social/atproto/commit/971d3e4c26ecfda746e83d458391715752ea7064), [`219480764`](https://github.com/bluesky-social/atproto/commit/2194807644cbdb0021e867437693300c1b0e55f5), [`971d3e4c2`](https://github.com/bluesky-social/atproto/commit/971d3e4c26ecfda746e83d458391715752ea7064)]:
  - @atproto/ozone@0.1.0
  - @atproto/api@0.11.1
  - @atproto/pds@0.4.7
  - @atproto/bsky@0.0.39

## 0.2.38

### Patch Changes

- Updated dependencies [[`4eaadc0ac`](https://github.com/bluesky-social/atproto/commit/4eaadc0acb6b73b9745dd7a2b929d02e58083ab0), [`4eaadc0ac`](https://github.com/bluesky-social/atproto/commit/4eaadc0acb6b73b9745dd7a2b929d02e58083ab0)]:
  - @atproto/common-web@0.2.4
  - @atproto/identity@0.3.3
  - @atproto/api@0.11.0
  - @atproto/lexicon@0.3.3
  - @atproto/syntax@0.2.1
  - @atproto/bsky@0.0.38
  - @atproto/ozone@0.0.17
  - @atproto/pds@0.4.6
  - @atproto/bsync@0.0.2
  - @atproto/crypto@0.3.0
  - @atproto/xrpc-server@0.4.4

## 0.2.37

### Patch Changes

- Updated dependencies [[`192223f12`](https://github.com/bluesky-social/atproto/commit/192223f127c0b226287df1ecfcd953636db08655)]:
  - @atproto/ozone@0.0.16
  - @atproto/bsky@0.0.37
  - @atproto/api@0.10.5
  - @atproto/pds@0.4.5

## 0.2.36

### Patch Changes

- Updated dependencies [[`6ec885992`](https://github.com/bluesky-social/atproto/commit/6ec8859929a16f9725319cc398b716acf913b01f), [`6ec885992`](https://github.com/bluesky-social/atproto/commit/6ec8859929a16f9725319cc398b716acf913b01f), [`6ec885992`](https://github.com/bluesky-social/atproto/commit/6ec8859929a16f9725319cc398b716acf913b01f)]:
  - @atproto/api@0.10.4
  - @atproto/bsky@0.0.36
  - @atproto/ozone@0.0.15
  - @atproto/pds@0.4.4

## 0.2.35

### Patch Changes

- Updated dependencies [[`2a0ceb818`](https://github.com/bluesky-social/atproto/commit/2a0ceb8180faa17de8061d4fa6c361b57a2005ed), [`2a0ceb818`](https://github.com/bluesky-social/atproto/commit/2a0ceb8180faa17de8061d4fa6c361b57a2005ed), [`2a0ceb818`](https://github.com/bluesky-social/atproto/commit/2a0ceb8180faa17de8061d4fa6c361b57a2005ed), [`2a0ceb818`](https://github.com/bluesky-social/atproto/commit/2a0ceb8180faa17de8061d4fa6c361b57a2005ed)]:
  - @atproto/api@0.10.3
  - @atproto/bsky@0.0.35
  - @atproto/ozone@0.0.14
  - @atproto/pds@0.4.3

## 0.2.34

### Patch Changes

- Updated dependencies [[`0c815b964`](https://github.com/bluesky-social/atproto/commit/0c815b964c030aa0f277c40bf9786f130dc320f4), [`61b3d2525`](https://github.com/bluesky-social/atproto/commit/61b3d25253353db2da1336004f94e7dc5adb0410), [`43531905c`](https://github.com/bluesky-social/atproto/commit/43531905ce1aec6d36d9be5943782811ecca6e6d), [`61b3d2525`](https://github.com/bluesky-social/atproto/commit/61b3d25253353db2da1336004f94e7dc5adb0410)]:
  - @atproto/syntax@0.2.0
  - @atproto/api@0.10.2
  - @atproto/bsky@0.0.34
  - @atproto/bsync@0.0.1
  - @atproto/lexicon@0.3.2
  - @atproto/ozone@0.0.13
  - @atproto/pds@0.4.2
  - @atproto/xrpc-server@0.4.3

## 0.2.33

### Patch Changes

- Updated dependencies [[`514aab92d`](https://github.com/bluesky-social/atproto/commit/514aab92d26acd43859285f46318e386846522b1)]:
  - @atproto/api@0.10.1
  - @atproto/bsky@0.0.33
  - @atproto/ozone@0.0.12
  - @atproto/pds@0.4.1

## 0.2.32

### Patch Changes

- Updated dependencies [[`b60719480`](https://github.com/bluesky-social/atproto/commit/b60719480f5f00bffd074a40e8ddc03aa93d137d), [`4c511b3d9`](https://github.com/bluesky-social/atproto/commit/4c511b3d9de41ffeae3fc11db941e7df04f4468a)]:
  - @atproto/api@0.10.0
  - @atproto/bsky@0.0.32
  - @atproto/ozone@0.0.11
  - @atproto/pds@0.4.0

## 0.2.31

### Patch Changes

- Updated dependencies [[`f79cc6339`](https://github.com/bluesky-social/atproto/commit/f79cc63390ae9dbd47a4ff5d694eec25b78b788e)]:
  - @atproto/api@0.9.8
  - @atproto/ozone@0.0.10
  - @atproto/bsky@0.0.31
  - @atproto/pds@0.3.19

## 0.2.30

### Patch Changes

- Updated dependencies [[`8c94979f7`](https://github.com/bluesky-social/atproto/commit/8c94979f73fc5057449e24e66ef2e09b0e17e55b)]:
  - @atproto/api@0.9.7
  - @atproto/bsky@0.0.30
  - @atproto/pds@0.3.18
  - @atproto/ozone@0.0.9

## 0.2.29

### Patch Changes

- Updated dependencies [[`e4ec7af03`](https://github.com/bluesky-social/atproto/commit/e4ec7af03608949fc3b00a845f547a77599b5ad0)]:
  - @atproto/api@0.9.6
  - @atproto/bsky@0.0.29
  - @atproto/ozone@0.0.8
  - @atproto/pds@0.3.17

## 0.2.28

### Patch Changes

- Updated dependencies [[`8994d363`](https://github.com/bluesky-social/atproto/commit/8994d3633adad1c02569d6d44ae896e18195e8e2)]:
  - @atproto/api@0.9.5
  - @atproto/bsky@0.0.28
  - @atproto/ozone@0.0.7
  - @atproto/pds@0.3.16

## 0.2.27

### Patch Changes

- Updated dependencies [[`4171c04a`](https://github.com/bluesky-social/atproto/commit/4171c04ad81c5734a4558bc41fa1c4f3a1aba18c)]:
  - @atproto/api@0.9.4
  - @atproto/bsky@0.0.27
  - @atproto/ozone@0.0.6
  - @atproto/pds@0.3.15

## 0.2.26

### Patch Changes

- Updated dependencies [[`5368245a`](https://github.com/bluesky-social/atproto/commit/5368245a6ef7095c86ad166fb04ff9bef27c3c3e)]:
  - @atproto/api@0.9.3
  - @atproto/bsky@0.0.26
  - @atproto/ozone@0.0.5
  - @atproto/pds@0.3.14

## 0.2.25

### Patch Changes

- Updated dependencies [[`15f38560`](https://github.com/bluesky-social/atproto/commit/15f38560b9e2dc3af8cf860826e7477234fe6a2d)]:
  - @atproto/api@0.9.2
  - @atproto/bsky@0.0.25
  - @atproto/ozone@0.0.4
  - @atproto/pds@0.3.13

## 0.2.24

### Patch Changes

- Updated dependencies [[`c6fc73ae`](https://github.com/bluesky-social/atproto/commit/c6fc73aee6c245d12f876abd11889b8dbd0ce2ed)]:
  - @atproto/api@0.9.1
  - @atproto/bsky@0.0.24
  - @atproto/ozone@0.0.3
  - @atproto/pds@0.3.12

## 0.2.23

### Patch Changes

- Updated dependencies [[`e43396af`](https://github.com/bluesky-social/atproto/commit/e43396af0973748dd2d034e88d35cf7ae8b4df2c), [`bf8d718c`](https://github.com/bluesky-social/atproto/commit/bf8d718cf918ac8d8a2cb1f57fde80535284642d), [`51fcba7a`](https://github.com/bluesky-social/atproto/commit/51fcba7a7945c604fc50e9545850a12ef0ee6da6)]:
  - @atproto/api@0.9.0
  - @atproto/bsky@0.0.23
  - @atproto/pds@0.3.11
  - @atproto/ozone@0.0.2

## 0.2.22

### Patch Changes

- Updated dependencies [[`14067733`](https://github.com/bluesky-social/atproto/commit/140677335f76b99129c1f593d9e11d64624386c6)]:
  - @atproto/api@0.8.0
  - @atproto/bsky@0.0.22
  - @atproto/pds@0.3.10

## 0.2.21

### Patch Changes

- Updated dependencies [[`8f3f43cb`](https://github.com/bluesky-social/atproto/commit/8f3f43cb40f79ff7c52f81290daec55cfb000093)]:
  - @atproto/api@0.7.4
  - @atproto/bsky@0.0.21
  - @atproto/pds@0.3.9

## 0.2.20

### Patch Changes

- Updated dependencies [[`7dec9df3`](https://github.com/bluesky-social/atproto/commit/7dec9df3b583ee8c06c0c6a7e32c259820dc84a5)]:
  - @atproto/api@0.7.3
  - @atproto/bsky@0.0.20
  - @atproto/pds@0.3.8

## 0.2.19

### Patch Changes

- Updated dependencies [[`ffe39aae`](https://github.com/bluesky-social/atproto/commit/ffe39aae8394394f73bbfaa9047a8b5818aa053a), [`ffe39aae`](https://github.com/bluesky-social/atproto/commit/ffe39aae8394394f73bbfaa9047a8b5818aa053a)]:
  - @atproto/bsky@0.0.19
  - @atproto/api@0.7.2
  - @atproto/pds@0.3.7

## 0.2.18

### Patch Changes

- Updated dependencies [[`60deea17`](https://github.com/bluesky-social/atproto/commit/60deea17622f7c574c18432a55ced4e1cdc1b3a1)]:
  - @atproto/api@0.7.1
  - @atproto/bsky@0.0.18
  - @atproto/pds@0.3.6

## 0.2.17

### Patch Changes

- Updated dependencies [[`45352f9b`](https://github.com/bluesky-social/atproto/commit/45352f9b6d02aa405be94e9102424d983912ca5d)]:
  - @atproto/api@0.7.0
  - @atproto/bsky@0.0.17
  - @atproto/pds@0.3.5

## 0.2.16

### Patch Changes

- Updated dependencies [[`3c0ef382`](https://github.com/bluesky-social/atproto/commit/3c0ef382c12a413cc971ae47ffb341236c545f60), [`378fc613`](https://github.com/bluesky-social/atproto/commit/378fc6132f621ca517897c9467ed5bba134b3776)]:
  - @atproto/syntax@0.1.5
  - @atproto/api@0.6.24
  - @atproto/bsky@0.0.16
  - @atproto/lexicon@0.3.1
  - @atproto/pds@0.3.4
  - @atproto/xrpc-server@0.4.2

## 0.2.15

### Patch Changes

- Updated dependencies [[`e1b5f253`](https://github.com/bluesky-social/atproto/commit/e1b5f2537a5ba4d8b951a741269b604856028ae5)]:
  - @atproto/crypto@0.3.0
  - @atproto/xrpc-server@0.4.1
  - @atproto/bsky@0.0.15
  - @atproto/identity@0.3.2
  - @atproto/pds@0.3.3
  - @atproto/api@0.6.23

## 0.2.14

### Patch Changes

- Updated dependencies [[`772736a0`](https://github.com/bluesky-social/atproto/commit/772736a01081f39504e1b19a1b3687783bb78f07)]:
  - @atproto/api@0.6.23
  - @atproto/bsky@0.0.14
  - @atproto/pds@0.3.2

## 0.2.13

### Patch Changes

- [#1788](https://github.com/bluesky-social/atproto/pull/1788) [`84e2d4d2`](https://github.com/bluesky-social/atproto/commit/84e2d4d2b6694f344d80c18672c78b650189d423) Thanks [@bnewbold](https://github.com/bnewbold)! - update license to "MIT or Apache2"

- Updated dependencies [[`ce49743d`](https://github.com/bluesky-social/atproto/commit/ce49743d7f8800d33116b88001d7b512553c2c89), [`84e2d4d2`](https://github.com/bluesky-social/atproto/commit/84e2d4d2b6694f344d80c18672c78b650189d423)]:
  - @atproto/lexicon@0.3.0
  - @atproto/xrpc-server@0.4.0
  - @atproto/common-web@0.2.3
  - @atproto/identity@0.3.1
  - @atproto/crypto@0.2.3
  - @atproto/syntax@0.1.4
  - @atproto/bsky@0.0.13
  - @atproto/api@0.6.22
  - @atproto/pds@0.3.1

## 0.2.12

### Patch Changes

- Updated dependencies [[`9c98a5ba`](https://github.com/bluesky-social/atproto/commit/9c98a5baaf503b02238a6afe4f6e2b79c5181693), [`bb039d8e`](https://github.com/bluesky-social/atproto/commit/bb039d8e4ce5b7f70c4f3e86d1327e210ef24dc3), [`35d108ce`](https://github.com/bluesky-social/atproto/commit/35d108ce94866ce1b3d147cd0620a0ba1c4ebcd7)]:
  - @atproto/api@0.6.21
  - @atproto/identity@0.3.0
  - @atproto/common-web@0.2.2
  - @atproto/bsky@0.0.12
  - @atproto/pds@0.3.0
  - @atproto/lexicon@0.2.3
  - @atproto/syntax@0.1.3
  - @atproto/xrpc-server@0.3.3

## 0.2.11

### Patch Changes

- [#1568](https://github.com/bluesky-social/atproto/pull/1568) [`41ee177f`](https://github.com/bluesky-social/atproto/commit/41ee177f5a440490280d17acd8a89bcddaffb23b) Thanks [@dholms](https://github.com/dholms)! - Added email verification and update flows

- Updated dependencies [[`41ee177f`](https://github.com/bluesky-social/atproto/commit/41ee177f5a440490280d17acd8a89bcddaffb23b), [`41ee177f`](https://github.com/bluesky-social/atproto/commit/41ee177f5a440490280d17acd8a89bcddaffb23b)]:
  - @atproto/api@0.6.20
  - @atproto/pds@0.1.20
  - @atproto/common-web@0.2.1
  - @atproto/bsky@0.0.11
  - @atproto/identity@0.2.1
  - @atproto/syntax@0.1.2
  - @atproto/xrpc-server@0.3.2

## 0.2.10

### Patch Changes

- Updated dependencies [[`35b616cd`](https://github.com/bluesky-social/atproto/commit/35b616cd82232879937afc88d3f77d20c6395276)]:
  - @atproto/api@0.6.19
  - @atproto/bsky@0.0.10
  - @atproto/pds@0.1.19

## 0.2.9

### Patch Changes

- Updated dependencies [[`2ce8a11b`](https://github.com/bluesky-social/atproto/commit/2ce8a11b8daf5d39027488c5dde8c47b0eb937bf)]:
  - @atproto/api@0.6.18
  - @atproto/bsky@0.0.9
  - @atproto/pds@0.1.18

## 0.2.8

### Patch Changes

- Updated dependencies [[`d96f7d9b`](https://github.com/bluesky-social/atproto/commit/d96f7d9b84c6fbab9711059c8584a77d892dcedd)]:
  - @atproto/bsky@0.0.8
  - @atproto/api@0.6.17
  - @atproto/pds@0.1.17

## 0.2.7

### Patch Changes

- Updated dependencies [[`56e2cf89`](https://github.com/bluesky-social/atproto/commit/56e2cf8999f6d7522529a9be8652c47545f82242)]:
  - @atproto/api@0.6.16
  - @atproto/bsky@0.0.7
  - @atproto/pds@0.1.16

## 0.2.6

### Patch Changes

- Updated dependencies [[`2cc329f2`](https://github.com/bluesky-social/atproto/commit/2cc329f26547217dd94b6bb11ee590d707cbd14f)]:
  - @atproto/api@0.6.15
  - @atproto/bsky@0.0.6
  - @atproto/pds@0.1.15

## 0.2.5

### Patch Changes

- Updated dependencies [[`b1dc3555`](https://github.com/bluesky-social/atproto/commit/b1dc355504f9f2e047093dc56682b8034518cf80)]:
  - @atproto/syntax@0.1.1
  - @atproto/api@0.6.14
  - @atproto/bsky@0.0.5
  - @atproto/pds@0.1.14
  - @atproto/xrpc-server@0.3.1

## 0.2.4

### Patch Changes

- Updated dependencies [[`3877210e`](https://github.com/bluesky-social/atproto/commit/3877210e7fb3c76dfb1a11eb9ba3f18426301d9f)]:
  - @atproto/api@0.6.13
  - @atproto/bsky@0.0.4
  - @atproto/pds@0.1.13
