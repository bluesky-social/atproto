---
'@atproto/oauth-provider-ui': patch
---

Describe `space:` scopes on the consent screen (including those granted through `include:` permission sets) and in the account page's app details:

- Each space type is named by its declaration's `title` (or its NSID), and each authority by its verified handle (shown as `handle.invalid` when it could not be verified, and by DID on the account page), along with the read, write and manage (create, update, delete spaces) access requested.
- The consent screen rates space access by how far it reaches. Spaces of one named authority are informational. Spaces of one type under any authority, or owned by the user (including a grant naming the user's own DID), get a cautionary notice. Every space on the network warns loudly and must be acknowledged before authorizing. Space access carried by an `include:` permission set is described in the set's card and does not warn.
- The `AuthorizeData` hydration data carries `spaces` and `spaceHandles` (new `Space`, `Spaces` and `SpaceHandles` types).
