---
'@atproto/lex-json': patch
---

Add a `copyMode` option (`'lazy'`, `'always'` or `'mutate'`) to `jsonToLex` and `lexToJson`, controlling whether the containers of the input are copied only when needed (default), always, or transformed in place.
