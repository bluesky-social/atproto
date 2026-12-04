---
'@atproto/bsync': patch
---

Keep long-polling `scanOperations`, `scanMuteOperations` and `scanNotifOperations` through notifications sent by another schema of the same database, instead of returning an empty page early.
