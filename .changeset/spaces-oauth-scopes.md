---
'@atproto/oauth-scopes': minor
---

Support the `space:` OAuth scope, which grants access to permissioned spaces: `space:<spaceType>` (or `space?spaceType=…`), narrowed by `authority` (`self` by default), `skey`, `collection`, `action` (`read_self`, `read`, `create`, `update`, `delete`) and `manage` (`create`, `update`, `delete`).

- Add `SpacePermission`, whose `withDefaultCollections()` and `withResolvedAuthority()` materialize a bare grant and a `self` authority at token issuance. `isAtprotoOauthScope()`, `normalizeAtprotoOauthScopeValue()` and `ScopesSet` handle `space:` scopes.
- Add `ScopePermissions#allowsSpace(target, operation)` and `assertSpace(target, operation)`, where the target (`SpaceTarget`) is a space ref string, an object with `spaceDid`, `spaceType` and `skey`, or a match reference that may hold wildcards. A `create`, `update` or `delete` check may pass `collection: '*'`, which only a grant covering every collection matches. `transition:generic` grants no space access.
- `space` permissions declared by `include:` permission sets, previously ignored, are now granted when their space type falls under the set's NSID authority, so `IncludeScope#toPermissions()` and `toScopes()` may return `SpacePermission`s and `space:` scopes.
- Add `listSpacePermissions(scope, getPermissionSet?)`, which lists the space permissions of a scope string (or iterable of scope values), including those carried by `include:` permission sets.
