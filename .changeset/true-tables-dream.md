---
"@atproto-labs/identity-resolver": minor
---

Strongly type the `handle` of `IdentityInfo` as `NormalizedHandle | typeof HANDLE_INVALID` instead of `string`. The new branded `NormalizedHandle` type is exported. `HANDLE_INVALID`, `asNormalizedHandle()`, `extractNormalizedHandle()` and `normalizeHandle()` now return branded types, and `isValidHandle()` is now a type guard. Custom `IdentityResolver` implementations must return a `NormalizedHandle` (e.g. via `asNormalizedHandle(handle) ?? HANDLE_INVALID`) instead of a plain `string`.

Handles are now validated before being lowercased, so input that only becomes a valid ASCII handle after lowercasing (e.g. one containing U+212A KELVIN SIGN) is now rejected.
