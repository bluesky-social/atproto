---
'@atproto/dev-env': patch
---

Close the services already started when creating a test network, PDS, AppView, bsync or Ozone instance fails partway through. `TestNetwork.close()` now closes its services one at a time, most recent first, rather than concurrently. `TestPlc` and `TestBsync` now implement `Symbol.asyncDispose`, like the other fixtures, and the `TestPds`, `TestBsky`, `TestBsync`, `TestOzone`, `TestNetworkNoAppView` and `TestNetwork` constructors take an optional last `AsyncDisposable` that `close()` releases (by default, one releasing the services they are given). `@atproto/dev-env` now depends on `core-js`, which installs global `AsyncDisposableStack` and `SuppressedError` polyfills on Node < 24.
