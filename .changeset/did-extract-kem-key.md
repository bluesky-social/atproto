---
'@atproto/did': patch
---

Add `extractKemKey()`, which returns the `#atproto_kem` verification method (a P-256 key, as `Multikey` or `EcdsaSecp256r1VerificationKey2019`) of an atproto DID document, and throws a `DidError` (`did-verification-method-not-found`) when none is present. Also export the `isAtprotoKemVerificationMethod()` guard, the `AtprotoKemVerificationMethod` type, and `ATPROTO_KEM_VERIFICATION_METHOD_TYPES` with its `SupportedAtprotoKemVerificationMethodType` type and `isAtprotoKemVerificationMethodType()` guard.
