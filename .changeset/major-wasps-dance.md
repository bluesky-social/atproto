---
'@atproto/lexicon': patch
---

Support deeply nested structures in `lexToIpld`, `ipldToLex`, `stringifyLex` and `jsonStringToLex` by using a non-recursive implementation. Deprecate `lexToJson`, `jsonToLex`, `stringifyLex` and `jsonStringToLex` in favor of their `@atproto/lex-json` equivalents.
