---
"@atproto/xrpc-server": patch
---

Match the name segment of XRPC method NSIDs case-sensitively. A request whose path differs from a registered method by the case of its name (e.g. `/xrpc/com.atproto.server.describeserver`) or of the `/xrpc/` prefix no longer reaches that method's handler. The domain authority of the NSID stays case-insensitive, as in `@atproto/lex-server`.
