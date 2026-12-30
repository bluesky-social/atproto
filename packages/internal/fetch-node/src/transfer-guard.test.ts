import { once } from 'node:events'
import { type AddressInfo, type Socket, createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { Agent as Undici6Agent, fetch as undici6Fetch } from 'undici_v6'
import { Agent as Undici7Agent, fetch as undici7Fetch } from 'undici_v7'
import { Agent as Undici8Agent, fetch as undici8Fetch } from 'undici_v8'
import { assert, describe, expect, it } from 'vitest'
import { createDispatcherFetch } from './dispatch.js'
import {
  TransferGuardError,
  type TransferGuardErrorCode,
  type TransferGuardOptions,
  transferGuardInterceptor,
} from './transfer-guard.js'

type Connection = { socket: Socket; closed: Promise<unknown> }

type RawServer = AsyncDisposable & {
  url: string
  connections: Connection[]
}

/** Reads requests and never answers them. */
const neverAnswer = (socket: Socket) => void socket.resume()

/**
 * A TCP server that hands each connection to `onConnection` as is, so a test
 * can answer with what an HTTP server would not send (endless 1xx responses,
 * a body dripped byte by byte) or stop reading.
 */
async function startRawServer(
  onConnection: (socket: Socket) => void,
): Promise<RawServer> {
  await using stack = new AsyncDisposableStack()
  const connections: Connection[] = []
  const server = stack.use(
    createServer((socket) => {
      socket.on('error', () => {})
      // @NOTE Not `once()`, which rejects on the reset of a client aborting.
      const closed = new Promise((resolve) => socket.once('close', resolve))
      connections.push({ socket, closed })
      onConnection(socket)
    }),
  )
  stack.defer(() => {
    for (const { socket } of connections) socket.destroy()
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const resources = stack.move()
  return {
    url: `http://127.0.0.1:${port}/`,
    connections,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

/** Resolves once `marker` has been read from `socket`. */
async function readUntil(socket: Socket, marker: string): Promise<void> {
  let received = ''
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const onData = (chunk: Buffer) => {
    received += String(chunk)
    if (received.includes(marker)) resolve()
  }
  socket.on('data', onData).once('error', reject)
  try {
    await promise
  } finally {
    socket.off('data', onData).off('error', reject)
  }
}

/**
 * Reads a request's head, then hands the socket to `respond`. The socket keeps
 * flowing, discarding the rest of the request, so that it observes the client
 * closing the connection.
 */
function onRequestHead(respond: (socket: Socket) => void) {
  return async (socket: Socket) => {
    await readUntil(socket, '\r\n\r\n')
    respond(socket)
  }
}

function writeEvery(socket: Socket, ms: number, data: string) {
  const interval = setInterval(() => socket.write(data), ms)
  socket.on('close', () => clearInterval(interval))
}

function guardErrorCode(err: unknown): TransferGuardErrorCode | undefined {
  for (let e = err; e instanceof Error; e = e.cause) {
    if (e instanceof TransferGuardError) return e.code
  }
  return undefined
}

type GuardedFetch = AsyncDisposable &
  ((url: string, init?: Record<string, unknown>) => Promise<Response>)

type UndiciImpl = {
  major: number
  guardedFetch: (options: TransferGuardOptions) => GuardedFetch
}

function guardedFetchFactory(
  createAgent: () => {
    compose(
      ...i: NonNullable<ReturnType<typeof transferGuardInterceptor>>[]
    ): unknown
    destroy(): Promise<void>
  },
  fetch: unknown,
) {
  return (options: TransferGuardOptions): GuardedFetch => {
    const interceptor = transferGuardInterceptor(options)
    assert(interceptor, 'at least one guard should be enabled')
    const agent = createAgent()
    const dispatcher = agent.compose(interceptor)
    return Object.assign(
      (url: string, init?: Record<string, unknown>) =>
        (fetch as (url: string, init: object) => Promise<Response>)(url, {
          ...init,
          dispatcher,
        }),
      { [Symbol.asyncDispose]: () => agent.destroy() },
    )
  }
}

const undiciImpls: UndiciImpl[] = [
  {
    major: 6,
    guardedFetch: guardedFetchFactory(() => new Undici6Agent(), undici6Fetch),
  },
  {
    major: 7,
    guardedFetch: guardedFetchFactory(() => new Undici7Agent(), undici7Fetch),
  },
  {
    major: 8,
    guardedFetch: guardedFetchFactory(() => new Undici8Agent(), undici8Fetch),
  },
]

const CHUNKED_OK =
  'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n'

describe.each(undiciImpls)('undici $major', ({ guardedFetch }) => {
  describe('headersDeadline', () => {
    it('aborts a request the peer never answers, closing its connection', async () => {
      await using server = await startRawServer(neverAnswer)
      await using fetch = guardedFetch({ headersDeadline: 100 })

      await expect(fetch(server.url)).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('HEADERS_DEADLINE_EXCEEDED')
        return true
      })
      await server.connections[0].closed
    })

    it('is not extended by 1xx responses', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) =>
          writeEvery(socket, 20, 'HTTP/1.1 103 Early Hints\r\n\r\n'),
        ),
      )
      await using fetch = guardedFetch({ headersDeadline: 200 })

      await expect(fetch(server.url)).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('HEADERS_DEADLINE_EXCEEDED')
        return true
      })
      await server.connections[0].closed
    })

    it('does not count the upload, nor a slow request body source', async () => {
      await using server = await startRawServer(async (socket) => {
        await readUntil(socket, '0\r\n\r\n')
        socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
      })
      await using fetch = guardedFetch({
        headersDeadline: 200,
        minTransferRate: { bytesPerSecond: 1e6, maxStall: 50 },
      })

      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (sent++ === 5) return controller.close()
          await sleep(100)
          controller.enqueue(new Uint8Array(1024))
        },
      })

      const res = await fetch(server.url, {
        method: 'POST',
        body,
        duplex: 'half',
      })
      expect(res.status).toBe(200)
      await expect(res.text()).resolves.toBe('ok')
    })
  })

  describe('maxInformationalResponses', () => {
    it('aborts a request after too many 1xx responses', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) =>
          writeEvery(socket, 5, 'HTTP/1.1 103 Early Hints\r\n\r\n'),
        ),
      )
      await using fetch = guardedFetch({ maxInformationalResponses: 3 })

      await expect(fetch(server.url)).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('TOO_MANY_INFORMATIONAL_RESPONSES')
        return true
      })
      await server.connections[0].closed
    })

    it('accepts up to the maximum', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) =>
          socket.end(
            'HTTP/1.1 103 Early Hints\r\n\r\n'.repeat(3) +
              'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok',
          ),
        ),
      )
      await using fetch = guardedFetch({ maxInformationalResponses: 3 })

      const res = await fetch(server.url)
      await expect(res.text()).resolves.toBe('ok')
    })
  })

  describe('minTransferRate', () => {
    it('aborts a response body dripped below the minimum rate', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) => {
          socket.write(CHUNKED_OK)
          writeEvery(socket, 20, '1\r\nx\r\n')
        }),
      )
      await using fetch = guardedFetch({
        minTransferRate: { bytesPerSecond: 1000, maxStall: 200 },
      })

      const res = await fetch(server.url)
      await expect(res.arrayBuffer()).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('TRANSFER_TOO_SLOW')
        return true
      })
      await server.connections[0].closed
    })

    it('accepts a body that takes longer than maxStall at a sufficient rate', async () => {
      const chunk = 'x'.repeat(100)
      await using server = await startRawServer(
        onRequestHead(async (socket) => {
          socket.write(CHUNKED_OK)
          for (let i = 0; i < 10; i++) {
            socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`)
            await sleep(50)
          }
          socket.end('0\r\n\r\n')
        }),
      )
      await using fetch = guardedFetch({
        minTransferRate: { bytesPerSecond: 1000, maxStall: 200 },
      })

      const res = await fetch(server.url)
      await expect(res.text()).resolves.toBe(chunk.repeat(10))
    })

    it('does not count the time its consumer keeps the body paused', async () => {
      const size = 32 * 1024 * 1024
      await using server = await startRawServer(
        onRequestHead((socket) =>
          socket.end(
            Buffer.concat([
              Buffer.from(`HTTP/1.1 200 OK\r\nContent-Length: ${size}\r\n\r\n`),
              Buffer.alloc(size),
            ]),
          ),
        ),
      )
      await using fetch = guardedFetch({
        minTransferRate: { bytesPerSecond: 1e6, maxStall: 100 },
      })

      const res = await fetch(server.url)
      const reader = res.body!.getReader()
      let received = (await reader.read()).value!.byteLength
      await sleep(400)
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        received += r.value.byteLength
      }
      expect(received).toBe(size)
    })

    it('aborts an upload the peer stops reading', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) => socket.pause()),
      )
      await using fetch = guardedFetch({
        minTransferRate: { bytesPerSecond: 1e6, maxStall: 200 },
      })

      // @NOTE Large enough to fill the socket buffers, but finite: undici 6
      // keeps reading a request body in a tight loop once the request failed.
      let chunks = 256
      const body = new ReadableStream<Uint8Array>({
        pull: (controller) =>
          chunks-- > 0
            ? controller.enqueue(new Uint8Array(64 * 1024))
            : controller.close(),
      })

      await expect(
        fetch(server.url, { method: 'POST', body, duplex: 'half' }),
      ).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('TRANSFER_TOO_SLOW')
        return true
      })
      server.connections[0].socket.resume()
      await server.connections[0].closed
    })
  })

  describe('maxResponseSize', () => {
    it('aborts a response body larger than the maximum', async () => {
      await using server = await startRawServer(
        onRequestHead((socket) =>
          socket.end(
            `HTTP/1.1 200 OK\r\nContent-Length: 4096\r\n\r\n${'x'.repeat(4096)}`,
          ),
        ),
      )
      await using fetch = guardedFetch({ maxResponseSize: 1024 })

      const res = await fetch(server.url)
      await expect(res.arrayBuffer()).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('RESPONSE_TOO_LARGE')
        return true
      })
    })
  })

  describe('maxResponsePause', () => {
    it('aborts a response body its consumer stops reading, closing its connection', async () => {
      const size = 32 * 1024 * 1024
      await using server = await startRawServer(
        onRequestHead((socket) =>
          socket.end(
            Buffer.concat([
              Buffer.from(`HTTP/1.1 200 OK\r\nContent-Length: ${size}\r\n\r\n`),
              Buffer.alloc(size),
            ]),
          ),
        ),
      )
      await using fetch = guardedFetch({ maxResponsePause: 200 })

      const res = await fetch(server.url)
      const reader = res.body!.getReader()
      await reader.read()

      await server.connections[0].closed
      await expect(
        (async () => {
          while (!(await reader.read()).done);
        })(),
      ).rejects.toSatisfy((err) => {
        expect(guardErrorCode(err)).toBe('RESPONSE_PAUSED_TOO_LONG')
        return true
      })
    })
  })
})

describe(transferGuardInterceptor, () => {
  it('is not built when every guard is disabled', () => {
    expect(
      transferGuardInterceptor({
        headersDeadline: false,
        maxInformationalResponses: false,
        minTransferRate: false,
        maxResponseSize: false,
        maxResponsePause: false,
      }),
    ).toBeUndefined()
  })

  it('accepts the limits of each guard', () => {
    expect(
      transferGuardInterceptor({
        headersDeadline: 0.5,
        maxInformationalResponses: 0,
        minTransferRate: { bytesPerSecond: 0.5, maxStall: 1 },
        maxResponseSize: 0,
        maxResponsePause: 1,
      }),
    ).toBeTypeOf('function')
  })

  it.each([
    ['headersDeadline', { headersDeadline: 0 }],
    ['headersDeadline', { headersDeadline: -1 }],
    ['headersDeadline', { headersDeadline: Infinity }],
    ['headersDeadline', { headersDeadline: NaN }],
    ['maxResponsePause', { maxResponsePause: 0 }],
    ['maxInformationalResponses', { maxInformationalResponses: -1 }],
    ['maxInformationalResponses', { maxInformationalResponses: 1.5 }],
    ['maxResponseSize', { maxResponseSize: Infinity }],
    ['maxResponseSize', { maxResponseSize: -1 }],
    [
      'minTransferRate.bytesPerSecond',
      { minTransferRate: { bytesPerSecond: 0, maxStall: 1 } },
    ],
    [
      'minTransferRate.maxStall',
      { minTransferRate: { bytesPerSecond: 1, maxStall: -1 } },
    ],
    [
      'minTransferRate',
      {
        minTransferRate:
          null as unknown as TransferGuardOptions['minTransferRate'],
      },
    ],
  ] satisfies [string, TransferGuardOptions][])(
    'rejects an invalid %s',
    (name, options) => {
      expect(() => transferGuardInterceptor(options)).toThrow(
        new RegExp(`^${name.replace('.', '\\.')} must be`),
      )
    },
  )
})

describe(createDispatcherFetch, () => {
  it('rejects invalid transfer guard options', () => {
    expect(() => createDispatcherFetch({ headersDeadline: -1 })).toThrow(
      TypeError,
    )
  })

  it('applies the transfer guards', async () => {
    await using server = await startRawServer(neverAnswer)
    await using fetch = createDispatcherFetch({ headersDeadline: 100 })

    await expect(fetch(server.url)).rejects.toSatisfy((err) => {
      expect(guardErrorCode(err)).toBe('HEADERS_DEADLINE_EXCEEDED')
      return true
    })
    assert(server.connections[0])
    await server.connections[0].closed
  })
})
