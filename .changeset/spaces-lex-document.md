---
'@atproto/lex-document': minor
---

Support `space` definitions in lexicon documents (`lexiconSpaceSchema`, `LexiconSpace`, `lexiconSpaceKeySchema`, `LexiconSpaceKey`): a main definition with a `key`, the recommended `collections`, and an optional `title` (with `title:lang`) and `description`. `LexiconSchemaBuilder` builds them as `l.Space`, whose collections reference the built record schemas, and fails if one of them is not a record.

**Breaking:** `MainLexiconDefinition` and the schemas returned by `LexiconSchemaBuilder.buildAll()` now include `space` definitions, which code that switches on a definition's `type` must handle.
