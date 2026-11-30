---
'@atproto/aws': patch
---

Drop the direct `@atproto/common-web` dependency, importing its helpers through `@atproto/common` instead, and build against the Node.js typings rather than the isomorphic ones.
