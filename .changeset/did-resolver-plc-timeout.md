---
'@atproto-labs/did-resolver': patch
---

`DidPlcMethod` gives up on a PLC directory that does not answer in 10 seconds, which its new `timeout` option changes. Export `PLC_DIRECTORY_URL`, its default directory.
