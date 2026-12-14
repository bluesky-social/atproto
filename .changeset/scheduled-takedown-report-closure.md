---
'@atproto/ozone': patch
---

Use the same account acknowledgement cascade for immediate and scheduled takedowns, and retry scheduled actions after transient PostgreSQL locking errors.
Send scheduled takedown emails after the takedown transaction commits.
