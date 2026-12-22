---
'@atproto-labs/fetch': patch
'@atproto-labs/fetch-node': patch
---

Add `getSafeFetch()`, which returns the `safeFetch` option, or throws when none is given, except on the device of the end user (in a browser window or web worker, or in a React Native app), where it defaults to `fetch`. Any fetch given as `safeFetch` is used as is: `safeFetch: globalThis.fetch` opts out of SSRF protection explicitly.
