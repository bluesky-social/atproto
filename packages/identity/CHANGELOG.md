# @atproto/identity

## 0.6.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** `fetch` is used for the hosts the operator trusts (`did:plc`, defaulting to `globalThis.fetch`) and as the inner fetch of the default `safeFetch`; `did:web` and handle resolution use the new `safeFetch` option, which defaults to an SSRF-protected fetch. A safe fetch must be passed as `safeFetch`: passed as `fetch`, it is wrapped by the default `safeFetch`, and `did:web` and handle resolution fail. To opt out of SSRF protection (e.g. against localhost), pass `safeFetch: globalThis.fetch`. `IdResolver`, `DidResolver`, `DidWebResolver` and `HandleResolver` are `AsyncDisposable`, closing the safe fetch they create.

### Patch Changes

- Updated dependencies [[`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12), [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12)]:
  - @atproto-labs/fetch-node@0.7.0

## 0.5.32

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.23

## 0.5.31

### Patch Changes

- Updated dependencies [[`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6)]:
  - @atproto-labs/fetch-node@0.6.1

## 0.5.30

### Patch Changes

- Updated dependencies [[`f1a620d`](https://github.com/bluesky-social/atproto/commit/f1a620d0fcffad8ec3c16ed2c5e3367abdcf8ecb)]:
  - @atproto/common-web@0.5.22

## 0.5.29

### Patch Changes

- [#6060](https://github.com/bluesky-social/atproto/pull/6060) [`a058087`](https://github.com/bluesky-social/atproto/commit/a0580878772aff01cc24b7ec907f0b221db5ac1c) Thanks [@matthieusieben](https://github.com/matthieusieben)! - The default fetch, used when no `fetch` is passed to a resolver, now resolves hostnames with a `dns.Resolver` instead of `dns.lookup`, through `@atproto-labs/fetch-node`'s new `createSafeFetch` default. It does not read `/etc/hosts` or apply search domains.
- Updated dependencies [[`a058087`](https://github.com/bluesky-social/atproto/commit/a0580878772aff01cc24b7ec907f0b221db5ac1c)]:
  - @atproto-labs/fetch-node@0.6.0

## 0.5.28

### Patch Changes

- Updated dependencies [[`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838), [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838)]:
  - @atproto/crypto@0.5.9
  - @atproto/common-web@0.5.21

## 0.5.27

### Patch Changes

- Updated dependencies [[`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41), [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41), [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41)]:
  - @atproto-labs/fetch-node@0.5.0

## 0.5.26

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.20

## 0.5.25

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.19

## 0.5.24

### Patch Changes

- Updated dependencies [[`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd), [`ce37237`](https://github.com/bluesky-social/atproto/commit/ce37237663b7ea87e8cc04cb995377d0ee5d2efd)]:
  - @atproto-labs/fetch-node@0.4.6
  - @atproto/crypto@0.5.8
  - @atproto/common-web@0.5.18

## 0.5.23

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.17

## 0.5.22

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/fetch-node@0.4.5

## 0.5.21

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/fetch-node@0.4.4
  - @atproto/common-web@0.5.16

## 0.5.20

### Patch Changes

- Updated dependencies [[`0e60f3f`](https://github.com/bluesky-social/atproto/commit/0e60f3f007cbd9812975489f0da19bf7613da831)]:
  - @atproto-labs/fetch-node@0.4.3

## 0.5.19

### Patch Changes

- [#5707](https://github.com/bluesky-social/atproto/pull/5707) [`8eac4b0`](https://github.com/bluesky-social/atproto/commit/8eac4b0c0e11170171a1978123078f0a0b17ddd3) Thanks [@foysalit](https://github.com/foysalit)! - Use a bounded in-memory DID cache with configurable Ozone cache limits.

## 0.5.18

### Patch Changes

- Updated dependencies [[`fc60876`](https://github.com/bluesky-social/atproto/commit/fc60876949cca1ca28e98273ecfc97a151d3ebfc)]:
  - @atproto-labs/fetch-node@0.4.2

## 0.5.17

### Patch Changes

- Updated dependencies []:
  - @atproto-labs/fetch-node@0.4.1
  - @atproto/common-web@0.5.15

## 0.5.16

### Patch Changes

- Updated dependencies [[`f8ed258`](https://github.com/bluesky-social/atproto/commit/f8ed25853dc91a16639decfaee2e0dcbb60808cd)]:
  - @atproto/crypto@0.5.7
  - @atproto/common-web@0.5.14

## 0.5.15

### Patch Changes

- [#5556](https://github.com/bluesky-social/atproto/pull/5556) [`5019f55`](https://github.com/bluesky-social/atproto/commit/5019f5537317ee75ad4527db212bc27c3085fe67) Thanks [@dependabot](https://github.com/apps/dependabot)! - build(deps-dev): bump the dev-dependencies group across 1 directory with 25 updates
- Updated dependencies [[`5019f55`](https://github.com/bluesky-social/atproto/commit/5019f5537317ee75ad4527db212bc27c3085fe67)]:
  - @atproto/common-web@0.5.13
  - @atproto/crypto@0.5.6

## 0.5.14

### Patch Changes

- [#5391](https://github.com/bluesky-social/atproto/pull/5391) [`30f8149`](https://github.com/bluesky-social/atproto/commit/30f8149e629f9afc3fe41cf66bd8482954d7c052) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove `dotenv` dependency

## 0.5.13

### Patch Changes

- [#5504](https://github.com/bluesky-social/atproto/pull/5504) [`1ff43e6`](https://github.com/bluesky-social/atproto/commit/1ff43e6e592b1c3ac44e9cd5585370063035a90d) Thanks [@devinivy](https://github.com/devinivy)! - Identity resolution now goes through a safe fetch by default. The handle
  `/.well-known/atproto-did` endpoint, `did:plc` and `did:web` all resolve through
  it. Each attempt is also bounded by `timeout` (default 3s), which previously had
  no effect on the handle endpoint.

  This changes behavior for anyone resolving against localhost or a private
  network — a test suite, a local dev stack, an internal PLC mirror. Those callers
  pass their own `fetch`, which is used as-is and never re-wrapped:

  ```ts
  new IdResolver({ plcUrl, fetch: globalThis.fetch })
  ```

  Non-ok DID responses now have their bodies cancelled explicitly, which a timeout
  helper had been doing implicitly.

- Updated dependencies [[`f88aa58`](https://github.com/bluesky-social/atproto/commit/f88aa5842df9aba9f208a6073272b43ef9bd089d)]:
  - @atproto-labs/fetch-node@0.4.0

## 0.5.12

### Patch Changes

- [#5488](https://github.com/bluesky-social/atproto/pull/5488) [`fe4087e`](https://github.com/bluesky-social/atproto/commit/fe4087ecb7a7cc53c7081c9f97d49121e5251c36) Thanks [@dependabot](https://github.com/apps/dependabot)! - Bump the dev-dependencies group across 1 directory with 30 updates

- Updated dependencies [[`fe4087e`](https://github.com/bluesky-social/atproto/commit/fe4087ecb7a7cc53c7081c9f97d49121e5251c36)]:
  - @atproto/common-web@0.5.12
  - @atproto/crypto@0.5.5

## 0.5.11

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.11

## 0.5.10

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.10

## 0.5.9

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.9

## 0.5.8

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.8

## 0.5.7

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.7

## 0.5.6

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.6

## 0.5.5

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f)]:
  - @atproto/common-web@0.5.5
  - @atproto/crypto@0.5.4

## 0.5.4

### Patch Changes

- Updated dependencies []:
  - @atproto/common-web@0.5.4

## 0.5.3

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add missing `@types` dependencies

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Build with `noImplicitAny` enabled

- Updated dependencies [[`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto/common-web@0.5.3
  - @atproto/crypto@0.5.3

## 0.5.2

### Patch Changes

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7)]:
  - @atproto/common-web@0.5.2
  - @atproto/crypto@0.5.2

## 0.5.1

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto/common-web@0.5.1
  - @atproto/crypto@0.5.1

## 0.5.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto/common-web@0.5.0
  - @atproto/crypto@0.5.0

## 0.4.12

### Patch Changes

- [#4669](https://github.com/bluesky-social/atproto/pull/4669) [`dc9644b`](https://github.com/bluesky-social/atproto/commit/dc9644bbeb1892931809568895162d823e4743d2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix lint warning

## 0.4.11

### Patch Changes

- [#4609](https://github.com/bluesky-social/atproto/pull/4609) [`00e6dbd`](https://github.com/bluesky-social/atproto/commit/00e6dbdcea295cfa3dff7eb7517420039cc3e821) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix `method.resolveNoCheck is not a function` error when using speciallt forged did method

- Updated dependencies []:
  - @atproto/common-web@0.4.16

## 0.4.10

### Patch Changes

- Updated dependencies [[`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7), [`261968fd6`](https://github.com/bluesky-social/atproto/commit/261968fd65014ded613e2bf085d61a7864b8fba7)]:
  - @atproto/common-web@0.4.4
  - @atproto/crypto@0.4.4

## 0.4.9

### Patch Changes

- Updated dependencies [[`055a413fb`](https://github.com/bluesky-social/atproto/commit/055a413fba4fab510ec899377154f1204ab12099)]:
  - @atproto/common-web@0.4.3
  - @atproto/crypto@0.4.4

## 0.4.8

### Patch Changes

- Updated dependencies [[`cc485d296`](https://github.com/bluesky-social/atproto/commit/cc485d29638488928b5efec3d4b0627040589812)]:
  - @atproto/common-web@0.4.2
  - @atproto/crypto@0.4.4

## 0.4.7

### Patch Changes

- Updated dependencies [[`4db923ca1`](https://github.com/bluesky-social/atproto/commit/4db923ca1c4fadd31d41c851933659e5186ee144)]:
  - @atproto/common-web@0.4.1
  - @atproto/crypto@0.4.4

## 0.4.6

### Patch Changes

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Apply new linting rules regarding import order

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update NodeJS engine requirement to >=18.7.0

- Updated dependencies [[`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd), [`8a30e0ed9`](https://github.com/bluesky-social/atproto/commit/8a30e0ed9239cb2037d54fb98e70e8b0cfbc3e39), [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd)]:
  - @atproto/common-web@0.4.0
  - @atproto/crypto@0.4.4

## 0.4.5

### Patch Changes

- Updated dependencies [[`1abfd74ec`](https://github.com/bluesky-social/atproto/commit/1abfd74ec7114e5d8e2411f7a4fa10bdce97e277)]:
  - @atproto/crypto@0.4.3

## 0.4.4

### Patch Changes

- [#3177](https://github.com/bluesky-social/atproto/pull/3177) [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove dependency on Axios

- Updated dependencies [[`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99), [`72eba67af`](https://github.com/bluesky-social/atproto/commit/72eba67af1af8320b5400bcb9319d5c3c8407d99)]:
  - @atproto/common-web@0.3.2
  - @atproto/crypto@0.4.2

## 0.4.3

### Patch Changes

- Updated dependencies [[`1982693e3`](https://github.com/bluesky-social/atproto/commit/1982693e3ea1fef4db76ac9aca3db8dc5ebf3fe0)]:
  - @atproto/crypto@0.4.2

## 0.4.2

### Patch Changes

- Updated dependencies [[`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3), [`eb20ff64a`](https://github.com/bluesky-social/atproto/commit/eb20ff64a2d8e3061c652e1e247bf9b0fe3c41a6)]:
  - @atproto/common-web@0.3.1
  - @atproto/crypto@0.4.1

## 0.4.1

### Patch Changes

- Updated dependencies [[`ebb318325`](https://github.com/bluesky-social/atproto/commit/ebb318325b6e80c4ea1a93a617569da2698afe31)]:
  - @atproto/crypto@0.4.1

## 0.4.0

### Minor Changes

- [#2169](https://github.com/bluesky-social/atproto/pull/2169) [`f689bd51a`](https://github.com/bluesky-social/atproto/commit/f689bd51a2f4e02d4eca40eb2568a1fcb95494e9) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Build system rework, stop bundling dependencies.

### Patch Changes

- Updated dependencies [[`f689bd51a`](https://github.com/bluesky-social/atproto/commit/f689bd51a2f4e02d4eca40eb2568a1fcb95494e9)]:
  - @atproto/common-web@0.3.0
  - @atproto/crypto@0.4.0

## 0.3.3

### Patch Changes

- [#2302](https://github.com/bluesky-social/atproto/pull/2302) [`4eaadc0ac`](https://github.com/bluesky-social/atproto/commit/4eaadc0acb6b73b9745dd7a2b929d02e58083ab0) Thanks [@dholms](https://github.com/dholms)! - Added methods for parsing labeler verification methods and services in DID Documents

- Updated dependencies [[`4eaadc0ac`](https://github.com/bluesky-social/atproto/commit/4eaadc0acb6b73b9745dd7a2b929d02e58083ab0)]:
  - @atproto/common-web@0.2.4
  - @atproto/crypto@0.3.0

## 0.3.2

### Patch Changes

- Updated dependencies [[`e1b5f253`](https://github.com/bluesky-social/atproto/commit/e1b5f2537a5ba4d8b951a741269b604856028ae5)]:
  - @atproto/crypto@0.3.0

## 0.3.1

### Patch Changes

- [#1788](https://github.com/bluesky-social/atproto/pull/1788) [`84e2d4d2`](https://github.com/bluesky-social/atproto/commit/84e2d4d2b6694f344d80c18672c78b650189d423) Thanks [@bnewbold](https://github.com/bnewbold)! - update license to "MIT or Apache2"

- Updated dependencies [[`84e2d4d2`](https://github.com/bluesky-social/atproto/commit/84e2d4d2b6694f344d80c18672c78b650189d423)]:
  - @atproto/common-web@0.2.3
  - @atproto/crypto@0.2.3

## 0.3.0

### Minor Changes

- [#1773](https://github.com/bluesky-social/atproto/pull/1773) [`bb039d8e`](https://github.com/bluesky-social/atproto/commit/bb039d8e4ce5b7f70c4f3e86d1327e210ef24dc3) Thanks [@dholms](https://github.com/dholms)! - Pass stale did doc into refresh cache functions

### Patch Changes

- [`35d108ce`](https://github.com/bluesky-social/atproto/commit/35d108ce94866ce1b3d147cd0620a0ba1c4ebcd7) Thanks [@devinivy](https://github.com/devinivy)! - Allow pds to serve did doc with credentials, API client to respect PDS listed in the did doc.

- Updated dependencies [[`35d108ce`](https://github.com/bluesky-social/atproto/commit/35d108ce94866ce1b3d147cd0620a0ba1c4ebcd7)]:
  - @atproto/common-web@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`41ee177f`](https://github.com/bluesky-social/atproto/commit/41ee177f5a440490280d17acd8a89bcddaffb23b)]:
  - @atproto/common-web@0.2.1
