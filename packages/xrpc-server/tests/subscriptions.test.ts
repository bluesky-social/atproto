import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { describe, expect, onTestFinished, test } from 'vitest'
import { WebSocket, WebSocketServer, createWebSocketStream } from 'ws'
import { wait } from '@atproto/common'
import { type LexiconDoc, Lexicons } from '@atproto/lexicon'
import {
  ErrorFrame,
  type Frame,
  MessageFrame,
  type StreamContext,
  Subscription,
  byFrame,
} from '../src/index.js'
import {
  basicAuthHeaders,
  buildAddLexicons,
  buildMethodLexicons,
  createBasicAuth,
  createServer,
} from './_util.js'

function closeWebSocketServer(wss: WebSocketServer) {
  for (const client of wss.clients) client.terminate()
  return new Promise<void>((resolve, reject) =>
    wss.close((err) => (err ? reject(err) : resolve())),
  )
}

const LEXICONS = [
  {
    lexicon: 1,
    id: 'io.example.streamOne',
    defs: {
      main: {
        type: 'subscription',
        parameters: {
          type: 'params',
          required: ['countdown'],
          properties: {
            countdown: { type: 'integer' },
          },
        },
        message: {
          schema: { type: 'union', refs: ['#countdownStatus'] },
        },
      },
      countdownStatus: {
        type: 'object',
        required: ['count'],
        properties: { count: { type: 'integer' } },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.streamTwo',
    defs: {
      main: {
        type: 'subscription',
        parameters: {
          type: 'params',
          required: ['countdown'],
          properties: {
            countdown: { type: 'integer' },
          },
        },
        message: {
          schema: {
            type: 'union',
            refs: ['#even', '#odd'],
          },
        },
      },
      even: {
        type: 'object',
        required: ['count'],
        properties: { count: { type: 'integer' } },
      },
      odd: {
        type: 'object',
        required: ['count'],
        properties: { count: { type: 'integer' } },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.streamAuth',
    defs: {
      main: {
        type: 'subscription',
        message: {
          schema: { type: 'union', refs: ['#auth'] },
        },
      },
      auth: {
        type: 'object',
        properties: {
          credentials: { type: 'ref', ref: '#credentials' },
          artifacts: { type: 'ref', ref: '#artifacts' },
        },
      },
      credentials: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      artifacts: {
        type: 'object',
        required: ['original'],
        properties: {
          original: { type: 'string' },
        },
      },
    },
  },
] as const satisfies LexiconDoc[]

const handlers = {
  'io.example.streamOne': async function* ({ params }: StreamContext) {
    const countdown = Number(params.countdown ?? 0)
    for (let i = countdown; i >= 0; i--) {
      await wait(0)
      yield { $type: 'io.example.streamOne#countdownStatus', count: i }
    }
  },
  'io.example.streamTwo': async function* ({ params }: StreamContext) {
    const countdown = Number(params.countdown ?? 0)
    for (let i = countdown; i >= 0; i--) {
      await wait(200)
      yield {
        $type: `io.example.streamTwo${i % 2 === 0 ? '#even' : '#odd'}`,
        count: i,
      }
    }
    yield {
      $type: 'io.example.otherNsid#done',
    }
  },
  'io.example.streamAuth': {
    auth: createBasicAuth({ username: 'admin', password: 'password' }),
    handler: async function* ({ auth }) {
      yield { ...auth, $type: 'io.example.streamAuth#auth' }
    },
  },
}

for (const buildServer of [buildMethodLexicons, buildAddLexicons]) {
  const it = test
    .extend('server', { scope: 'file' }, () => buildServer(LEXICONS, handlers))
    .extend('port', { scope: 'file' }, async ({ server }, { onCleanup }) => {
      const s = await createServer(server)
      onCleanup(() => s[Symbol.asyncDispose]())
      return (s.address() as AddressInfo).port
    })

  describe(buildServer, () => {
    // @NOTE we need to clone because "new Lexicons" will mutate the lexicon
    // definitions
    const lex = new Lexicons(structuredClone(LEXICONS))

    it('streams messages', async ({ port }) => {
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.streamOne?countdown=5`,
      )

      const frames: Frame[] = []
      for await (const frame of byFrame(ws)) {
        frames.push(frame)
      }

      expect(frames).toEqual([
        new MessageFrame({ count: 5 }, { type: '#countdownStatus' }),
        new MessageFrame({ count: 4 }, { type: '#countdownStatus' }),
        new MessageFrame({ count: 3 }, { type: '#countdownStatus' }),
        new MessageFrame({ count: 2 }, { type: '#countdownStatus' }),
        new MessageFrame({ count: 1 }, { type: '#countdownStatus' }),
        new MessageFrame({ count: 0 }, { type: '#countdownStatus' }),
      ])
    })

    it('streams messages in a union', async ({ port }) => {
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.streamTwo?countdown=5`,
      )

      const frames: Frame[] = []
      for await (const frame of byFrame(ws)) {
        frames.push(frame)
      }

      expect(frames).toEqual([
        new MessageFrame({ count: 5 }, { type: '#odd' }),
        new MessageFrame({ count: 4 }, { type: '#even' }),
        new MessageFrame({ count: 3 }, { type: '#odd' }),
        new MessageFrame({ count: 2 }, { type: '#even' }),
        new MessageFrame({ count: 1 }, { type: '#odd' }),
        new MessageFrame({ count: 0 }, { type: '#even' }),
        new MessageFrame({}, { type: 'io.example.otherNsid#done' }),
      ])
    })

    it('resolves auth into handler', async ({ port }) => {
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.streamAuth`,
        {
          headers: basicAuthHeaders({
            username: 'admin',
            password: 'password',
          }),
        },
      )

      const frames: Frame[] = []
      for await (const frame of byFrame(ws)) {
        frames.push(frame)
      }

      expect(frames).toEqual([
        new MessageFrame(
          {
            credentials: {
              username: 'admin',
            },
            artifacts: {
              original: 'YWRtaW46cGFzc3dvcmQ=',
            },
          },
          {
            type: '#auth',
          },
        ),
      ])
    })

    it('errors immediately on bad parameter', async ({ port }) => {
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.streamOne`,
      )

      const frames: Frame[] = []
      for await (const frame of byFrame(ws)) {
        frames.push(frame)
      }

      expect(frames).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            error: 'InvalidRequest',
            message: expect.stringContaining('countdown'),
          }),
        }),
      ])
    })

    it('errors immediately on bad auth', async ({ port }) => {
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.streamAuth`,
        {
          headers: basicAuthHeaders({
            username: 'bad',
            password: 'wrong',
          }),
        },
      )

      const frames: Frame[] = []
      for await (const frame of byFrame(ws)) {
        frames.push(frame)
      }

      expect(frames).toEqual([
        new ErrorFrame({
          error: 'AuthenticationRequired',
          message: 'Authentication Required',
        }),
      ])
    })

    it('does not websocket upgrade at bad endpoint', async ({ port }) => {
      const ws = new WebSocket(`ws://localhost:${port}/xrpc/does.not.exist`)
      const drainStream = async () => {
        for await (const _bytes of createWebSocketStream(ws)) {
          // drain
        }
      }
      await expect(drainStream).rejects.toHaveProperty('code', 'ECONNRESET')
    })

    describe('Subscription liveness', () => {
      it('a bare abort() closes 1000, not 1006', async () => {
        // This is how @atproto/sync's Firehose shuts down. A realm-crossing
        // instanceof once broke it, but only in multi-realm runtimes (jest's ESM
        // VM contexts, which the repo no longer uses): node and vitest are
        // single-realm, so this guards the close code, not that case.
        const wss = new WebSocketServer({ port: 0 })
        onTestFinished(() => closeWebSocketServer(wss))
        await once(wss, 'listening')
        const { port } = wss.address() as AddressInfo
        let serverSaw: number | undefined
        wss.on('connection', (s) => {
          s.on('close', (c) => {
            serverSaw = c
          })
        })
        const ac = new AbortController()
        const sub = new Subscription({
          service: `ws://localhost:${port}`,
          method: 'io.example.streamOne',
          signal: ac.signal,
          validate: (o) => o,
        })
        const consume = (async () => {
          try {
            for await (const _ of sub) {
              /* silent server */
            }
          } catch {
            /* abort */
          }
        })()
        await new Promise((r) => setTimeout(r, 300))
        ac.abort()
        await consume
        for (let i = 0; i < 40 && serverSaw === undefined; i++) {
          await new Promise((r) => setTimeout(r, 25))
        }
        expect(serverSaw).toBe(1000)
      }, 20000)

      it('pings a silent server, so a dead connection is detected', async () => {
        // The previous client started a heartbeat unconditionally and no caller
        // ever passed the option, so an opt-in default silently removed
        // dead-connection detection everywhere: a black-holed TCP connection
        // parks forever with no error and no reconnect.
        //
        // A short interval is passed here to keep the test quick; the wiring it
        // exercises is the same one that carries the 10s default.
        const wss = new WebSocketServer({ port: 0 })
        onTestFinished(() => closeWebSocketServer(wss))
        await once(wss, 'listening')
        const { port: silentPort } = wss.address() as AddressInfo

        let pings = 0
        wss.on('connection', (socket) => {
          socket.on('ping', () => pings++)
        })

        const ac = new AbortController()
        const sub = new Subscription({
          service: `ws://localhost:${silentPort}`,
          method: 'io.example.streamOne',
          heartbeatIntervalMs: 40,
          signal: ac.signal,
          validate: (obj) => obj,
        })

        const consume = (async () => {
          try {
            for await (const _ of sub) {
              // The server never sends: this parks until aborted below.
            }
          } catch {
            // The abort surfaces here; not what this test is about.
          }
        })()

        await wait(400)
        ac.abort(new Error('test cleanup'))
        await consume

        expect(pings).toBeGreaterThan(0)
      })
    })

    describe('Subscription consumer', () => {
      it('receives messages w/ skips', async ({ port }) => {
        const sub = new Subscription({
          service: `ws://localhost:${port}`,
          method: 'io.example.streamOne',
          getParams: () => ({ countdown: 5 }),
          validate: (obj) => {
            const result = lex.assertValidXrpcMessage<{ count: number }>(
              'io.example.streamOne',
              obj,
            )
            if (!result.count || result.count % 2) {
              return result
            }
          },
        })

        const messages: { count: number }[] = []
        for await (const msg of sub) {
          messages.push(msg)
        }

        expect(messages).toEqual([
          { $type: 'io.example.streamOne#countdownStatus', count: 5 },
          { $type: 'io.example.streamOne#countdownStatus', count: 3 },
          { $type: 'io.example.streamOne#countdownStatus', count: 1 },
          { $type: 'io.example.streamOne#countdownStatus', count: 0 },
        ])
      })

      it('reconnects w/ param update', async ({ port, server }) => {
        let countdown = 10
        let reconnects = 0
        const sub = new Subscription({
          service: `ws://localhost:${port}`,
          method: 'io.example.streamOne',
          onReconnectError: () => reconnects++,
          getParams: () => ({ countdown }),
          validate: (obj) => {
            return lex.assertValidXrpcMessage<{ count: number }>(
              'io.example.streamOne',
              obj,
            )
          },
        })

        let disconnected = false
        for await (const msg of sub) {
          expect(msg.count).toBeGreaterThanOrEqual(countdown - 1) // No skips
          countdown = Math.min(countdown, msg.count) // Only allow forward movement
          if (msg.count <= 6 && !disconnected) {
            disconnected = true
            // @ts-expect-error protected field
            server.subscriptions.forEach(({ wss }) => {
              wss.clients.forEach((c) => c.terminate())
            })
          }
        }

        expect(countdown).toEqual(0)
        expect(reconnects).toBeGreaterThan(0)
      })

      it('aborts with signal', async ({ port }) => {
        const abortController = new AbortController()
        const sub = new Subscription({
          service: `ws://localhost:${port}`,
          method: 'io.example.streamOne',
          signal: abortController.signal,
          getParams: () => ({ countdown: 10 }),
          validate: (obj) => {
            const result = lex.assertValidXrpcMessage<{ count: number }>(
              'io.example.streamOne',
              obj,
            )
            return result
          },
        })

        let error
        let disconnected = false
        const messages: { count: number }[] = []
        try {
          for await (const msg of sub) {
            messages.push(msg)
            if (msg.count <= 6 && !disconnected) {
              disconnected = true
              abortController.abort(new Error('Oops!'))
            }
          }
        } catch (err) {
          error = err
        }

        expect(error).toEqual(new Error('Oops!'))
        expect(messages).toEqual([
          { $type: 'io.example.streamOne#countdownStatus', count: 10 },
          { $type: 'io.example.streamOne#countdownStatus', count: 9 },
          { $type: 'io.example.streamOne#countdownStatus', count: 8 },
          { $type: 'io.example.streamOne#countdownStatus', count: 7 },
          { $type: 'io.example.streamOne#countdownStatus', count: 6 },
        ])
      })
    })
  })
}
