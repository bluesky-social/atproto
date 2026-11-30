---
'@atproto/lex-schema': patch
---

Export `recordKey()`, the schema of a key matching a `LexiconRecordKey`, and `recordKeyLiteral()`, the schema of a literal record key (e.g. `recordKeyLiteral('self')`). Both throw a `TypeError` on an invalid key. Also export the `LEXICON_RKEY_ANY`, `LEXICON_RKEY_TID`, `LEXICON_RKEY_NSID` and `LEXICON_RKEY_LITERAL_PREFIX` constants.
