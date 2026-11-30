---
'@atproto/lex-schema': patch
---

`l.space()` infers the record schemas of its collections from the whole list, so a space type of collections with different keys or types (as `lex build` writes one, a `typedRef` to each) type-checks, and so does a list mixing record schemas and references to them.
