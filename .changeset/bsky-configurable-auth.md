---
'@atproto/bsky': minor
---

Make auth configurable and remove Entryway session auth.

- `BSKY_AUTH_DISABLE_ANONYMOUS=true` rejects requests without a bearer token on optional-auth routes.
- `BSKY_AUTH_DISABLE_SERVICE=true` rejects service JWTs on standard-auth routes. The mod service's service JWTs are still accepted.
- Both default to `false`.
- Remove Entryway session auth, `BSKY_ENTRYWAY_JWT_PUBLIC_KEY_HEX`, and its logs. It is handled fully on BSG now.
- Rename the service JWT label of the `auth.verifier.requests` metric from `standard` to `service`.
