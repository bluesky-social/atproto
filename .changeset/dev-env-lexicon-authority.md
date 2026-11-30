---
'@atproto/dev-env': patch
---

`TestNetworkNoAppView` accepts `lexiconAuthority`, to create a lexicon authority account that every PDS resolves lexicons from, as `TestNetwork` always does. The lexicon authority now also publishes a `com.example.group` space declaration.
