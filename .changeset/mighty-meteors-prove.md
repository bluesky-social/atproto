---
"@atproto/space": patch
"@atproto/xrpc-server": patch
---

Retry JWT signature verification with a freshly resolved key when the cached key can't verify the signature at all, such as after the issuer's signing key rotated to another curve.
