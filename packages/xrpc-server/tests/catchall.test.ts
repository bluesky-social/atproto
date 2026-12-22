import { once } from 'node:events'
import * as http from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { describe, expect, it, vi } from 'vitest'
import type { LexiconDoc } from '@atproto/lexicon'
import * as xrpcServer from '../src/index.js'
import { serverUrl } from './_fixtures.js'
import { createServer } from './_util.js'

const LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.known',
    defs: {
      main: {
        type: 'query',
        output: { encoding: 'application/json' },
      },
    },
  },
]

describe('catchall', () => {
  it('is an express route, so requests it serves carry "/xrpc/:nsid"', async () => {
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: (req, res) => {
        res.json({ route: req.route?.path ?? null })
      },
    })
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}/xrpc/io.example.proxied`)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ route: '/xrpc/:nsid' })
  })

  it('does not take precedence over methods added after construction', async () => {
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: (req, res) => {
        res.json({ from: 'catchall' })
      },
    })
    server.method('io.example.known', () => ({
      encoding: 'application/json',
      body: { from: 'method' },
    }))
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}/xrpc/io.example.known`)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ from: 'method' })
  })

  it.each([
    '/xrpc/',
    '/xrpc/?foo=bar',
    '/xrpc/a/b',
    '/xrpc/io.example.a/b',
    '/xrpc/a',
    // Express fails to decode it as the route's parameter
    '/xrpc/%E0%A4%A',
  ])('rejects the malformed path %s with InvalidRequest', async (path) => {
    let catchallCalls = 0
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: (req, res) => {
        catchallCalls++
        res.json({})
      },
    })
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}${path}`)
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: 'InvalidRequest',
      message: 'invalid xrpc path',
    })
    expect(catchallCalls).toBe(0)
  })

  it('returns MethodNotImplemented for unknown methods without a catchall', async () => {
    const server = xrpcServer.createServer(LEXICONS)
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}/xrpc/io.example.unknown`)
    expect(res.status).toBe(501)
  })

  it('passes known methods without a handler on to the host app', async () => {
    const server = xrpcServer.createServer(LEXICONS)
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}/xrpc/io.example.known`)
    expect(res.status).toBe(404)
  })

  it('forwards an error thrown after the response was sent, and keeps the connection', async () => {
    const error = new Error('after response')
    const parsed = Promise.withResolvers<unknown>()
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: async (req, res) => {
        res.end('ok')
        await once(res, 'close')
        throw error
      },
      errorParser: (err) => {
        parsed.resolve(err)
        return xrpcServer.XRPCError.fromError(err)
      },
    })
    await using stack = new AsyncDisposableStack()
    const httpServer = stack.use(await createServer(server))
    const agent = stack.adopt(
      new http.Agent({ keepAlive: true, maxSockets: 1 }),
      (agent) => agent.destroy(),
    )
    const url = `${serverUrl(httpServer)}/xrpc/io.example.proxied`

    const first = await get(url, agent)
    expect(first.statusCode).toBe(200)
    await expect(parsed.promise).resolves.toBe(error)

    const second = await get(url, agent)
    expect(second.statusCode).toBe(200)
    expect(second.reusedSocket).toBe(true)
  })

  it('does not forward an error thrown after the client disconnected', async () => {
    const started = Promise.withResolvers<void>()
    const thrown = Promise.withResolvers<void>()
    const errorParser = vi.fn((err: unknown) =>
      xrpcServer.XRPCError.fromError(err),
    )
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: async (req, res) => {
        started.resolve()
        await once(res, 'close')
        thrown.resolve()
        throw new Error('after disconnect')
      },
      errorParser,
    })
    await using httpServer = await createServer(server)

    const request = http.get(`${serverUrl(httpServer)}/xrpc/io.example.proxied`)
    request.on('error', () => {})
    await started.promise
    request.destroy()
    await thrown.promise
    // Let the rejection reach the error handling of the catchall route
    await new Promise(setImmediate)

    expect(errorParser).not.toHaveBeenCalled()
  })

  it('forwards the error of a stream that failed while piped to the response', async () => {
    const error = new Error('upstream failed')
    const piped = Promise.withResolvers<{ closed: boolean; errored: unknown }>()
    const parsed = Promise.withResolvers<unknown>()
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: async (req, res) => {
        let closed = false
        res.once('close', () => {
          closed = true
        })
        res.writeHead(200, { 'content-type': 'text/plain' })
        try {
          await pipeline(
            Readable.from(
              (async function* () {
                yield 'partial'
                throw error
              })(),
            ),
            res,
          )
        } finally {
          piped.resolve({ closed, errored: res.errored })
        }
      },
      errorParser: (err) => {
        parsed.resolve(err)
        return xrpcServer.XRPCError.fromError(err)
      },
    })
    await using httpServer = await createServer(server)

    const request = http.get(`${serverUrl(httpServer)}/xrpc/io.example.proxied`)
    request.on('error', () => {})

    // The response was closed, aborting the signal, before the error was
    // thrown: only `res.errored` tells it apart from a client disconnect.
    await expect(piped.promise).resolves.toEqual({
      closed: true,
      errored: error,
    })
    await expect(parsed.promise).resolves.toBe(error)
  })

  it('leaves non-XRPC paths to the host app', async () => {
    let catchallCalls = 0
    const server = xrpcServer.createServer(LEXICONS, {
      catchall: (req, res) => {
        catchallCalls++
        res.json({})
      },
    })
    await using httpServer = await createServer(server)

    const res = await fetch(`${serverUrl(httpServer)}/xrpc`)
    expect(res.status).toBe(404)
    expect(catchallCalls).toBe(0)
  })
})

async function get(url: string, agent: http.Agent) {
  const request = http.get(url, { agent })
  const [response] = (await once(request, 'response')) as [http.IncomingMessage]
  response.resume()
  await once(response, 'end')
  return { statusCode: response.statusCode, reusedSocket: request.reusedSocket }
}
