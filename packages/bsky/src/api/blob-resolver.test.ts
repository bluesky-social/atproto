import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  type IncomingMessage,
  type RequestListener,
  createServer,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { request } from 'undici'
import { describe, expect, it, test } from 'vitest'
import { cidForRawHash } from '@atproto/lex-data'
import type { ServerConfig } from '../config.js'
import type { AppContext } from '../context.js'
import { handler as errorHandler } from '../error.js'
import {
  RATE_LIMIT_BYPASS_HEADER,
  createBlobDispatcher,
} from './blob-dispatcher.js'
import { createMiddleware, matchesHostname } from './blob-resolver.js'

const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const BLOB = Buffer.from('blob')
const CID = cidForRawHash(createHash('sha256').update(BLOB).digest())
const BYPASS_KEY = 'bypass-key'
/** The hostname of the PDS `startAppview()` starts. */
const PDS_HOSTNAME = '127.0.0.1'

async function startServer(handler: RequestListener) {
  await using stack = new AsyncDisposableStack()
  const requests: IncomingMessage[] = []
  let connections = 0
  const server = stack.use(
    createServer((req, res) => {
      requests.push(req)
      handler(req, res)
    }),
  )
  server.on('connection', () => {
    connections++
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const cleanup = stack.move()
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    /** Counts the attempts to fetch over TLS too, which make no request. */
    get connections() {
      return connections
    },
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  }
}

type AppviewOptions = {
  /** `BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES` */
  redirectHostnames: string[]
  takenDown?: boolean
  /**
   * How the PDS answers `getBlob`, given the origin of the redirect target, or
   * `undefined` to serve the blob.
   */
  pds?: (
    target: string,
    req: IncomingMessage,
  ) => { status: number; location?: string } | undefined
}

/**
 * An appview whose PDS (plain http, as SSRF protection is off) answers with
 * `options.pds`, or with the blob. A redirect target serves the blob too.
 */
async function startAppview(options: AppviewOptions) {
  await using stack = new AsyncDisposableStack()
  const serveBlob: RequestListener = (_req, res) => {
    res
      .writeHead(200, {
        'content-type': 'image/jpeg',
        'content-length': BLOB.length,
      })
      .end(BLOB)
  }
  const target = stack.use(await startServer(serveBlob))
  const pds = stack.use(
    await startServer((req, res) => {
      const answer = options.pds?.(target.origin, req)
      if (!answer) return serveBlob(req, res)
      const { status, location } = answer
      res.writeHead(status, {
        'cache-control': 'no-store',
        ...(location && { location }),
      })
      res.end()
    }),
  )

  const cfg = {
    disableSsrfProtection: true,
    proxyAllowHTTP2: false,
    proxyBodyTimeout: 30e3,
    proxyHeadersTimeout: 30e3,
    proxyMaxResponseSize: 10 * 1024 * 1024,
    proxyMaxRetries: 0,
    proxyPreferCompressed: false,
    blobRateLimitBypassKey: BYPASS_KEY,
    blobRateLimitBypassHostname: PDS_HOSTNAME,
    blobRedirectDownstreamHostnames: options.redirectHostnames,
  } as ServerConfig
  const blobDispatcher = createBlobDispatcher(cfg)
  stack.defer(() => blobDispatcher.close())
  const ctx = {
    cfg,
    dataplane: {
      getIdentityByDid: async () => ({
        services: new TextEncoder().encode(
          JSON.stringify({
            atproto_pds: { Type: 'AtprotoPersonalDataServer', URL: pds.origin },
          }),
        ),
      }),
      getBlobTakedown: async () => ({ takenDown: options.takenDown ?? false }),
    },
    blobDispatcher,
  } as unknown as AppContext

  const app = express().use(createMiddleware(ctx)).use(errorHandler)
  const appview = stack.use(await startServer(app))
  const cleanup = stack.move()
  return {
    url: `${appview.origin}/blob/${DID}/${CID}`,
    pds,
    target,
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  }
}

const presigned = (target: string) =>
  `${target.replace('http:', 'https:')}/presigned?X-Amz-Signature=abc`

describe(createMiddleware, () => {
  test.each([
    { note: 'when no PDS is listed', redirectHostnames: [] },
    {
      note: 'of a PDS that is not listed',
      redirectHostnames: ['pds.example.com', '.example.com'],
    },
  ])('follows the redirect $note', async ({ redirectHostnames }) => {
    await using appview = await startAppview({
      redirectHostnames,
      pds: (target) => ({ status: 307, location: `${target}/presigned` }),
    })
    const res = await request(appview.url)

    expect(res.statusCode).toBe(200)
    expect(Buffer.from(await res.body.arrayBuffer())).toEqual(BLOB)
    expect(appview.target.requests).toHaveLength(1)
  })

  test.each(['GET', 'HEAD'] as const)(
    'passes a redirect of the PDS on to a %s request',
    async (method) => {
      await using appview = await startAppview({
        redirectHostnames: [PDS_HOSTNAME],
        pds: (target) => ({ status: 307, location: presigned(target) }),
      })
      const res = await request(appview.url, { method })

      expect(res.statusCode).toBe(307)
      expect(res.headers).toMatchObject({
        location: presigned(appview.target.origin),
        'cache-control': 'no-store',
        'content-security-policy': `default-src 'none'; sandbox`,
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'x-xss-protection': '0',
      })
      expect(await res.body.text()).toBe('')
      expect(appview.pds.requests.map((req) => req.method)).toEqual([method])
      expect(appview.target.connections).toBe(0)
    },
  )

  // The PDS answers a HEAD without redirecting to a URL presigned for GET.
  it('asks a listed PDS with HEAD for a HEAD request', async () => {
    await using appview = await startAppview({
      redirectHostnames: [PDS_HOSTNAME],
    })
    const res = await request(appview.url, { method: 'HEAD' })

    expect(res.statusCode).toBe(200)
    expect(res.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'content-length': String(BLOB.length),
      'content-security-policy': `default-src 'none'; sandbox`,
      'x-content-type-options': 'nosniff',
    })
    expect(await res.body.text()).toBe('')
    expect(appview.pds.requests.map((req) => req.method)).toEqual(['HEAD'])
  })

  // Not every PDS implementation routes a HEAD to `getBlob`.
  it('asks a PDS that is not listed with GET for a HEAD request', async () => {
    await using appview = await startAppview({
      redirectHostnames: [],
      pds: (_target, req) =>
        req.method === 'HEAD' ? { status: 405 } : undefined,
    })
    const res = await request(appview.url, { method: 'HEAD' })

    expect(res.statusCode).toBe(200)
    expect(res.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'content-security-policy': `default-src 'none'; sandbox`,
      'x-content-type-options': 'nosniff',
    })
    expect(await res.body.text()).toBe('')
    expect(appview.pds.requests.map((req) => req.method)).toEqual(['GET'])
  })

  it('reuses the connection to the PDS after passing a redirect on', async () => {
    await using appview = await startAppview({
      redirectHostnames: [PDS_HOSTNAME],
      pds: (target) => ({ status: 307, location: presigned(target) }),
    })
    for (let i = 0; i < 2; i++) {
      const res = await request(appview.url)
      expect(res.statusCode).toBe(307)
      await res.body.dump()
    }

    expect(appview.pds.requests).toHaveLength(2)
    expect(appview.pds.connections).toBe(1)
  })

  it('streams the blob the PDS serves when enabled', async () => {
    await using appview = await startAppview({
      redirectHostnames: [PDS_HOSTNAME],
    })
    const res = await request(appview.url)

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-security-policy']).toBe(
      `default-src 'none'; sandbox`,
    )
    expect(Buffer.from(await res.body.arrayBuffer())).toEqual(BLOB)
  })

  test.each([
    {
      note: 'to http',
      pds: (target: string) => ({
        status: 307,
        location: `${target}/presigned`,
      }),
    },
    {
      note: 'with userinfo',
      pds: (target: string) => ({
        status: 302,
        location: presigned(target).replace('://', '://user:secret@'),
      }),
    },
    { note: 'without a location', pds: () => ({ status: 307 }) },
    {
      note: 'to an invalid location',
      pds: () => ({ status: 307, location: 'https://[invalid' }),
    },
  ])('answers 502 to a redirect $note', async ({ pds }) => {
    await using appview = await startAppview({
      redirectHostnames: [PDS_HOSTNAME],
      pds,
    })
    const res = await request(appview.url)

    expect(res.statusCode).toBe(502)
    expect(await res.body.json()).toMatchObject({ message: 'Upstream Error' })
    expect(appview.target.connections).toBe(0)
  })

  it('refuses a blob the appview took down without asking the PDS', async () => {
    await using appview = await startAppview({
      redirectHostnames: [PDS_HOSTNAME],
      takenDown: true,
      pds: (target) => ({ status: 307, location: presigned(target) }),
    })
    const res = await request(appview.url)

    expect(res.statusCode).toBe(404)
    await res.body.dump()
    expect(appview.pds.connections).toBe(0)
  })

  test.each([
    { note: 'following a redirect', passedOn: false },
    { note: 'passing a redirect on', passedOn: true },
  ])(
    'sends the rate limit bypass header to the PDS only, $note',
    async ({ passedOn }) => {
      await using appview = await startAppview({
        redirectHostnames: passedOn ? [PDS_HOSTNAME] : [],
        pds: (target) => ({
          status: 307,
          location: passedOn ? presigned(target) : `${target}/presigned`,
        }),
      })
      const res = await request(appview.url)
      await res.body.dump()

      expect(
        appview.pds.requests.map(
          (req) => req.headers[RATE_LIMIT_BYPASS_HEADER],
        ),
      ).toEqual([BYPASS_KEY])
      expect(appview.target.requests).toHaveLength(passedOn ? 0 : 1)
      for (const req of appview.target.requests) {
        expect(req.headers).not.toHaveProperty(RATE_LIMIT_BYPASS_HEADER)
      }
    },
  )
})

describe(matchesHostname, () => {
  test.each([
    { note: 'the hostname itself', pattern: 'pds.example.com', expected: true },
    {
      note: 'a subdomain, without a leading dot',
      hostname: 'a.pds.example.com',
      pattern: 'pds.example.com',
      expected: false,
    },
    {
      note: 'a lookalike hostname',
      hostname: 'evilpds.example.com',
      pattern: 'pds.example.com',
      expected: false,
    },
    {
      note: 'a subdomain, with a leading dot',
      pattern: '.example.com',
      expected: true,
    },
    {
      note: 'a deeper subdomain',
      hostname: 'a.pds.example.com',
      pattern: '.example.com',
      expected: true,
    },
    {
      note: 'the domain of a leading dot pattern',
      hostname: 'example.com',
      pattern: '.example.com',
      expected: false,
    },
    {
      note: 'a lookalike domain',
      hostname: 'pds.badexample.com',
      pattern: '.example.com',
      expected: false,
    },
  ])('$note', ({ hostname = 'pds.example.com', pattern, expected }) => {
    expect(matchesHostname(hostname, pattern)).toBe(expected)
  })
})
