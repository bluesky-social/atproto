---
'@atproto/xrpc-server': patch
---

Serialize deeply nested JSON responses without throwing, and add `inputProcessingOptions` to control the parsing limits applied to request payloads of routes registered with `server.add()`.
