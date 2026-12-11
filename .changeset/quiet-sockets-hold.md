---
"@atproto/pds": patch
"@atproto/ozone": patch
---

`start()` takes a `socket` option: a server already listening on the configured port, whose socket it takes over rather than listening on the port itself.
