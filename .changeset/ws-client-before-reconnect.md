---
'@atproto/ws-client': patch
---

Add the `beforeReconnect({ attempt, signal })` hook, awaited alongside the backoff before each redial, so a new connection can wait for whatever the previous one left running. `signal` aborts with the stream, and a rejection ends the stream with that error.
