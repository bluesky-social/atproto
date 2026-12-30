# @atproto-labs/fetch

## 0.6.0

### Minor Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** `fetchOkProcessor()` and `fetchOkTransformer()` take an options object (`{ customMessage, statusCodes }`) instead of a custom message. `statusCodes` lists the only status codes accepted (any 2xx status by default).

### Patch Changes

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `bindFetch()` properly types the input fetch function to be called with a single `Request` argument instead of separate `input` and `init` arguments.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Export the `OnCancellationError` type of `cancelBody()`.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `createTimedFetch()`, and deprecate `timedFetch` in its favor. It passes its input and init on to the fetch it wraps, without building a `Request` from them.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add `getSafeFetch()`, which returns the `safeFetch` option, or throws when none is given, except on the device of the end user (in a browser window or web worker, or in a React Native app), where it defaults to `fetch`. Any fetch given as `safeFetch` is used as is: `safeFetch: globalThis.fetch` opts out of SSRF protection explicitly.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `loggedFetch()` logs a clone of the request, so that it no longer consumes the body it sends.

- [#6213](https://github.com/bluesky-social/atproto/pull/6213) [`5987fc8`](https://github.com/bluesky-social/atproto/commit/5987fc83ca7486b3e7a764ef688e9294dd2c7a12) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Keep the utilities working in React Native apps, whose `Headers`, `Request` and `Response` come from the whatwg-fetch polyfill:
  
  - `createTimedFetch()` and `fetchMaxSizeProcessor()` return the response as is when they can't wrap its body (whatwg-fetch's `Response` can't be built from a stream): there, `createTimedFetch()` only bounds the wait for the response, and `fetchMaxSizeProcessor()` only checks `Content-Length`.
  - The `Request` built by `asRequest()` (and so by the request transforms, `bindFetch()` and `loggedFetch()`) keeps its `redirect` mode, which whatwg-fetch's `Request` drops, so that `expo/fetch` honors it.

## 0.5.1

### Patch Changes

- [#5593](https://github.com/bluesky-social/atproto/pull/5593) [`7896473`](https://github.com/bluesky-social/atproto/commit/7896473c7c594308ecfd7b40b58c496c3c7c13e6) Thanks [@devinivy](https://github.com/devinivy)! - Add an explicit return type to `bindFetch`.

## 0.5.0

### Minor Changes

- [#6015](https://github.com/bluesky-social/atproto/pull/6015) [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41) Thanks [@matthieusieben](https://github.com/matthieusieben)! - **Breaking:** `isIp`, `ifString`, `MaxBytesTransformStream`, `padLines`, `logCancellationError`, `stringifyMessage` and the `ThisParameterOverride` type are no longer exported from `@atproto-labs/fetch`, nor re-exported from `@atproto-labs/fetch-node`.

### Patch Changes

- [#6017](https://github.com/bluesky-social/atproto/pull/6017) [`c9d2ad9`](https://github.com/bluesky-social/atproto/commit/c9d2ad93cf0f3527622a72842d867c4cf70dc993) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `fetchJsonProcessor` only reports a body that fails to parse as "Unable to parse response as JSON". Errors while reading the body now propagate as they are, and a streamed body exceeding `fetchMaxSizeProcessor`'s limit fails with a `FetchResponseError` (502, "Response too large"), as an oversized `Content-Length` already did.

- [#6020](https://github.com/bluesky-social/atproto/pull/6020) [`58ca16d`](https://github.com/bluesky-social/atproto/commit/58ca16d32ccb50b30e1d4c800c6263af7511a4ff) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Ensure that abort errors have a `name` property on platforms that don't provide a DOMException class

- [#6015](https://github.com/bluesky-social/atproto/pull/6015) [`50ffa3a`](https://github.com/bluesky-social/atproto/commit/50ffa3a18cdae58b7dedf777aafc0bc0eb471c41) Thanks [@matthieusieben](https://github.com/matthieusieben)! - `timedFetch` now rejects with the abort reason of the request's signal, rejects with a `TimeoutError` when its own timeout elapses, and no longer sends a request whose signal is already aborted.

## 0.4.3

### Patch Changes

- [#5950](https://github.com/bluesky-social/atproto/pull/5950) [`b9b1ca7`](https://github.com/bluesky-social/atproto/commit/b9b1ca7f176b93d12e39685799c5f2e1f9a63be7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update `vitest` to v5, `vite` to v8.3.8 and `rolldown` to v1.3.3 (dev dependencies)

## 0.4.2

### Patch Changes

- [#5805](https://github.com/bluesky-social/atproto/pull/5805) [`a93db66`](https://github.com/bluesky-social/atproto/commit/a93db663f51405031b9fc12b6f57968a435fddec) Thanks [@mozzius](https://github.com/mozzius)! - `peekJson` no longer constructs a `Response` to enforce its size limit, so it works when the global `Response` can't wrap a stream (e.g. React Native's whatwg-fetch polyfill alongside Expo's `fetch`). A body over the limit now rejects with a `FetchResponseError`.

## 0.4.1

### Patch Changes

- Updated dependencies [[`7aa8e7e`](https://github.com/bluesky-social/atproto/commit/7aa8e7e9e1422f053447879def4d4cf92a05adbb)]:
  - @atproto-labs/pipe@0.2.5

## 0.4.0

### Minor Changes

- [#5591](https://github.com/bluesky-social/atproto/pull/5591) [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make `DEFAULT_FORBIDDEN_DOMAIN_NAMES` readonly

### Patch Changes

- [#5591](https://github.com/bluesky-social/atproto/pull/5591) [`f98b78a`](https://github.com/bluesky-social/atproto/commit/f98b78adbc8963e49823117b007422211f6d3ff2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Make `DEFAULT_FORBIDDEN_DOMAIN_NAMES` readonly

## 0.3.6

### Patch Changes

- [#5503](https://github.com/bluesky-social/atproto/pull/5503) [`f88aa58`](https://github.com/bluesky-social/atproto/commit/f88aa5842df9aba9f208a6073272b43ef9bd089d) Thanks [@devinivy](https://github.com/devinivy)! - `safeFetchWrap()` now applies its url policy — the protocol, custom port,
  hostname, forbidden-domain-name and literal-IP checks — to every request it
  issues, rather than only to the one it was handed. The policy runs again at
  dispatch time, which is the layer that observes each redirect hop, and a hop is
  refused before its connection is made.

  The dispatcher is installed even when `ssrfProtection` (or `allowPrivateIps`)
  relaxes the unicast requirement, so relaxing that no longer relaxes the
  remaining checks along with it. As a consequence, a custom `dispatcher` can no
  longer be supplied through the request init in that configuration.

  This requires undici's `Dispatcher.compose()`, which is feature-detected rather
  than inferred from a version number: on a NodeJS whose bundled undici predates
  it, constructing a safe fetch now throws instead of issuing requests without the
  per-hop checks.

  Redirect handling itself is unchanged: bodies are still replayed across 307/308,
  methods still downgrade on 301/302/303, and the existing timeout still covers
  the whole chain rather than a single hop.

  `@atproto-labs/fetch` exposes the policy as three url-level predicates —
  `checkProtocolPolicy()`, `checkHostHeaderPolicy()` and
  `checkForbiddenDomainNamePolicy()` — which return the reason a url is
  unacceptable instead of throwing. The request transforms built on them are
  unchanged, status codes included.

## 0.3.5

### Patch Changes

- [#5266](https://github.com/bluesky-social/atproto/pull/5266) [`f136380`](https://github.com/bluesky-social/atproto/commit/f136380964a8ea52ef031a9732d3d1f1f1ab0c4a) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix type definition of `JsonObject` to match record variant from `Json` type

## 0.3.4

### Patch Changes

- [#5197](https://github.com/bluesky-social/atproto/pull/5197) [`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Rewrite import statements to be compatible with TypeScript's `verbatimModuleSyntax` config.

- Updated dependencies [[`a0c49d9`](https://github.com/bluesky-social/atproto/commit/a0c49d9e8bc685c5a747a8d3b2775c73c63fdb6f)]:
  - @atproto-labs/pipe@0.2.4

## 0.3.3

### Patch Changes

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update TypeScript build to rely on references to composite internal projects

- [#5099](https://github.com/bluesky-social/atproto/pull/5099) [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Bundle only necessary files in the NPM tarball, including the `CHANGELOG.md` and `README.md` files (if present).

- Updated dependencies [[`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07), [`b43ec31`](https://github.com/bluesky-social/atproto/commit/b43ec31f247f4461725b01226885f88bd430ca07)]:
  - @atproto-labs/pipe@0.2.3

## 0.3.2

### Patch Changes

- [#5148](https://github.com/bluesky-social/atproto/pull/5148) [`60e9b83`](https://github.com/bluesky-social/atproto/commit/60e9b8391f212c274b1f21991ee2a3a2d14f2f88) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix support of NodeJS 24 and before

- [#5148](https://github.com/bluesky-social/atproto/pull/5148) [`60e9b83`](https://github.com/bluesky-social/atproto/commit/60e9b8391f212c274b1f21991ee2a3a2d14f2f88) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Minor url parsing optimization

- [#5151](https://github.com/bluesky-social/atproto/pull/5151) [`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Update dependencies

- Updated dependencies [[`a51c45d`](https://github.com/bluesky-social/atproto/commit/a51c45d38f6bd7b8765f640e564cf921d52162e7)]:
  - @atproto-labs/pipe@0.2.2

## 0.3.1

### Patch Changes

- [#4967](https://github.com/bluesky-social/atproto/pull/4967) [`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Use TypeScript 7 to build package

- Updated dependencies [[`9fc720c`](https://github.com/bluesky-social/atproto/commit/9fc720ce75f3ee88a5e48a9be919b07c7647f6f5)]:
  - @atproto-labs/pipe@0.2.1

## 0.3.0

### Minor Changes

- [#4929](https://github.com/bluesky-social/atproto/pull/4929) [`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Drop support for Node.js 18 and 20. Node.js 22 is now the minimum supported version. Docker images now use Node.js 24.

- [#4943](https://github.com/bluesky-social/atproto/pull/4943) [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9) Thanks [@devinivy](https://github.com/devinivy)! - **BREAKING:** Convert to pure ESM. All packages now ship `"type": "module"` with ES module output and Node16 module resolution.

  Node.js 22's `require()` compatibility layer can still load these packages in CommonJS code.

- [#4930](https://github.com/bluesky-social/atproto/pull/4930) [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705) Thanks [@devinivy](https://github.com/devinivy)! - Build with TypeScript 6.0.

### Patch Changes

- Updated dependencies [[`f01c59f`](https://github.com/bluesky-social/atproto/commit/f01c59f5bd3f75fb8b47a9eecd4858b84033fb7c), [`c459153`](https://github.com/bluesky-social/atproto/commit/c459153395a30ce89e050892c8fab7dc98e019b9), [`908bece`](https://github.com/bluesky-social/atproto/commit/908bece169258bff5ad121e5eec157d6ded6f705)]:
  - @atproto-labs/pipe@0.2.0

## 0.2.3

### Patch Changes

- [#3821](https://github.com/bluesky-social/atproto/pull/3821) [`5050b6550`](https://github.com/bluesky-social/atproto/commit/5050b6550e07e71b0a524eda0b71b837583294d4) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow `follow` redirect mode, when explicitly set.

- Updated dependencies [[`5050b6550`](https://github.com/bluesky-social/atproto/commit/5050b6550e07e71b0a524eda0b71b837583294d4)]:
  - @atproto-labs/pipe@0.1.1

## 0.2.2

### Patch Changes

- [#2945](https://github.com/bluesky-social/atproto/pull/2945) [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Improved error response parsing

- [#2945](https://github.com/bluesky-social/atproto/pull/2945) [`850e39843`](https://github.com/bluesky-social/atproto/commit/850e39843cb0ec9ea716675f7568c0c601f45e29) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Remove explicit dependency on "zod". Improved typing of `fetchJsonZodProcessor` function.

## 0.2.1

### Patch Changes

- [#3220](https://github.com/bluesky-social/atproto/pull/3220) [`61dc0d60e`](https://github.com/bluesky-social/atproto/commit/61dc0d60e19b88c6427a54c6d95a391b5f4da7bd) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Apply new linting rules regarding import order

## 0.2.0

### Minor Changes

- [#3343](https://github.com/bluesky-social/atproto/pull/3343) [`5ece8c6ae`](https://github.com/bluesky-social/atproto/commit/5ece8c6aeab9c5c3f51295d93ed6e27c3c6095c2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Fix typo in `ResponseTranformer` and `fetchResponseJsonTranformer`

### Patch Changes

- [#3343](https://github.com/bluesky-social/atproto/pull/3343) [`5ece8c6ae`](https://github.com/bluesky-social/atproto/commit/5ece8c6aeab9c5c3f51295d93ed6e27c3c6095c2) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Response mime type check is now case-insensitive (as per rfc2616)

## 0.1.2

### Patch Changes

- [#3135](https://github.com/bluesky-social/atproto/pull/3135) [`622654672`](https://github.com/bluesky-social/atproto/commit/6226546725d1bb0375e3c9e0d71af173e8253c4f) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Support parsing of more fetch() errors

## 0.1.1

### Patch Changes

- [#2770](https://github.com/bluesky-social/atproto/pull/2770) [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Expose extractUrl utility

- [#2770](https://github.com/bluesky-social/atproto/pull/2770) [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add redirectCheckRequestTransform utility to prevent request redirects

- [#2770](https://github.com/bluesky-social/atproto/pull/2770) [`a07b21151`](https://github.com/bluesky-social/atproto/commit/a07b21151f1850340c4b7797ebb11521b1a6cdf3) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Allow customizing fetch logging function

## 0.1.0

### Minor Changes

- [#2482](https://github.com/bluesky-social/atproto/pull/2482) [`a8d6c1123`](https://github.com/bluesky-social/atproto/commit/a8d6c112359f5c4c0cfbe2df63443ed275f2a646) Thanks [@matthieusieben](https://github.com/matthieusieben)! - Add OAuth provider capability & support for DPoP signed tokens

### Patch Changes

- Updated dependencies [[`a8d6c1123`](https://github.com/bluesky-social/atproto/commit/a8d6c112359f5c4c0cfbe2df63443ed275f2a646)]:
  - @atproto-labs/pipe@0.1.0
