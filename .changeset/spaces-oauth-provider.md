---
'@atproto/oauth-provider': patch
---

Support `space:` scopes in authorization requests.

- The consent screen receives the declarations of the requested space types, resolved as lexicons, and the verified handles of the space authorities the scopes name, including those carried by `include:` permission sets (`AuthorizationResultAuthorize` gains `spaces` and `spaceHandles`). Only a bare `space:<spaceType>` grant requires its declaration: one that cannot be resolved fails the request with `invalid_scope`. An authority whose handle cannot be verified is left out of `spaceHandles` and shown as `handle.invalid`.
- When a token is issued or refreshed, a bare `space:<spaceType>` grant, including one carried by an `include:` permission set, is expanded to the collections its declaration lists, and an `authority` of `self` is resolved to the user's DID.
