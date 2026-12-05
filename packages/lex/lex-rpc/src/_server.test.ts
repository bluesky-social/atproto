import { once } from 'node:events'
import {
  type IncomingMessage,
  type RequestListener,
  createServer,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { type WebSocket, WebSocketServer } from 'ws'

export async function startServer(requestListener?: RequestListener) {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(createServer(requestListener))
  await once(server.listen(0), 'listening')
  const { port } = server.address() as AddressInfo
  const cleanup = stack.move()
  return {
    service: `http://localhost:${port}`,
    async [Symbol.asyncDispose]() {
      await cleanup.disposeAsync()
    },
  }
}

export type Connection = { ws: WebSocket; req: IncomingMessage; index: number }

/**
 * Starts a WebSocket server; dispose with `await using`. `onConnection` is
 * called for every accepted connection, with its 0-based index. `status`, when
 * set, rejects every upgrade request with that HTTP status instead.
 */
export async function startWssServer(
  onConnection: (connection: Connection) => void,
  { status }: { status?: number } = {},
) {
  await using stack = new AsyncDisposableStack()
  const requests: IncomingMessage[] = []
  const closes: number[] = []
  const server = stack.use(createServer())
  const wss = stack.adopt(
    new WebSocketServer({
      server,
      verifyClient: (info, callback) => {
        requests.push(info.req)
        if (status) callback(false, status)
        else callback(true)
      },
    }),
    (wss) =>
      new Promise<void>((res, rej) =>
        wss.close((err) => (err ? rej(err) : res())),
      ),
  )
  let index = 0
  wss.on('connection', (ws, req) => {
    ws.on('close', (code) => closes.push(code))
    onConnection({ ws, req, index: index++ })
  })
  await once(server.listen(0), 'listening')
  const { port } = server.address() as AddressInfo
  const cleanup = stack.move()
  return {
    origin: new URL(`ws://localhost:${port}`),
    requests,
    closes,
    async [Symbol.asyncDispose]() {
      for (const ws of wss.clients) ws.terminate()
      await cleanup.disposeAsync()
    },
  }
}
