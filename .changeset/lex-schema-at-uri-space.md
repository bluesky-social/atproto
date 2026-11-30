---
'@atproto/lex': minor
'@atproto/lex-schema': minor
---

`at-uri` strings (`l.string({ format: 'at-uri' })`, `isAtUriString()`, `AtUriString`) also accept [permissioned space](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data) URIs: `at:space/{spaceDid}/{spaceType}/{skey}`, optionally followed by `/{authorDid}/{collection}/{rkey}`. Code that assumes a validated `at-uri` value starts with `at://` must handle them.
