---
'@atproto/dev-env': patch
---

`TestNetwork` creates the DIDs of the ozone and lexicon-authority accounts on the PLC, rather than on a third-party PDS that it started to host them until they migrated to its PDS. The PDSes of `TestNetworkNoAppView` are configured with the lexicon authority's DID from the start.
