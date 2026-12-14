---
'@atproto/pds': patch
---

`PDS_SQLITE_DISABLE_WAL_AUTO_CHECKPOINT` disables WAL auto-checkpointing on the sequencer database too, whose SQLite pragmas were never applied.
