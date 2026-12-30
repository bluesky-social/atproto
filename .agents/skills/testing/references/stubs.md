# Stubs

## Stubbing a server

Prefer stubbing per test, with no server: most clients take a `fetch` or fetch handler, so build one in the test that answers just the calls it makes and records what the client sent, then assert on both. [packages/api/src/\_xrpc-fetch.test.ts](../../../../packages/api/src/_xrpc-fetch.test.ts) builds such a `fetch` from a per-test map of XRPC handlers; [packages/lex/lex-client/src/client.test.ts](../../../../packages/lex/lex-client/src/client.test.ts) is a minimal one. Keep state out of shared stubs: when a test needs read-after-write, give it its own small store. When a test needs an actual XRPC server (routing, input validation), register handlers on an `@atproto/lex-server` `LexRouter` and hand the client `fetch: (input, init) => router.fetch(new Request(input, init))`: it runs in-process, with no port. Use `serve()` from `@atproto/lex-server/nodejs` only when the code under test opens its own connection (a websocket, a URL handed to another process), as [packages/sync/src/firehose/\_stub-pds.test.ts](../../../../packages/sync/src/firehose/_stub-pds.test.ts) does for the firehose.

## Waiting on servers and sockets

Wait for an event with `await once(emitter, 'listening')` from `node:events`, never `new Promise((r) => emitter.once('listening', r))`: `once` rejects on `'error'`, while the hand-rolled promise never settles (a taken port becomes a hook timeout, or a worker that never exits). Give every polling loop a deadline. A close must be awaited and reject on its error: a bare `server.close()` returns before the server has closed, and `server.close(resolve)` drops the error. Close and dispose servers as [Tearing down](../SKILL.md#tearing-down) describes.
