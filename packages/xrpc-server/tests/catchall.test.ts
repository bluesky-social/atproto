import { describe, expect, it } from 'vitest'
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
