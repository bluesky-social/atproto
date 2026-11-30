---
'@atproto/lex': patch
---

Support `space` lexicon definitions.

- `lex build` generates an `l.space()` schema for a `space` definition, whose collections are `l.typedRef()`s to the generated record schemas, and exports its NSID as `$spaceType`. Building a space fails if one of its collections is not a record. `space-ref` strings are typed as `l.SpaceRefString`.
- `lex install` installs the collections a `space` definition lists as its dependencies.
- Re-export the new `@atproto/lex-schema` API: `l.space()` and `Space`, the `space-ref` string format (`SpaceRefString`, `isSpaceRefString()`), `recordKey()` and `recordKeyLiteral()` (the schemas of a key matching a `LexiconRecordKey`, and of a given `literal:` key), and the `LEXICON_RKEY_ANY`, `LEXICON_RKEY_TID`, `LEXICON_RKEY_NSID` and `LEXICON_RKEY_LITERAL_PREFIX` constants.
