import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo, LookupFunction } from 'node:net'
import { gzipSync } from 'node:zlib'
import { Agent as Undici8Agent } from 'undici'
import { Agent as Undici6Agent } from 'undici_v6'
import { Agent as Undici7Agent } from 'undici_v7'
import { assert, describe, expect, it, test, vi } from 'vitest'
import { stubResolvers } from './dns/_stub-resolvers.test.ts'
import { createSafeFetch } from './fetch-safe.js'
import type { Dispatcher } from './safe-dispatcher.js'

type TestServer = AsyncDisposable & { origin: (host?: string) => string }

async function startServer(listener: RequestListener): Promise<TestServer> {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(createServer(listener))
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const resources = stack.move()
  return {
    origin: (host = '127.0.0.1') => `http://${host}:${port}`,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

/**
 * A server that records every request it receives, so a test can assert that a
 * blocked hop never reached the network rather than merely that it errored.
 */
async function recordingServer(listener?: RequestListener) {
  const requests: string[] = []
  const server = await startServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(`${req.method} ${req.url} ${body}`)
    if (listener) return listener(req, res)
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('final')
  })
  return { ...server, requests }
}

async function redirectingServer(location: () => string, status = 302) {
  return startServer((req, res) => {
    res.writeHead(status, { location: location() })
    res.end()
  })
}

describe(createSafeFetch, () => {
  it('follows a redirect to an allowed destination', async () => {
    await using target = await recordingServer()
    await using entry = await redirectingServer(
      () => `${target.origin()}/final`,
    )

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      forbiddenDomainNames: [],
    })

    const res = await safeFetch(`${entry.origin('localhost')}/start`, {
      redirect: 'follow',
    })

    expect(res.status).toBe(200)
    await expect(res.text()).resolves.toBe('final')
    expect(target.requests).toHaveLength(1)
  })

  it('applies the url policy to redirect hops, not just the initial url', async () => {
    await using target = await recordingServer()
    await using entry = await redirectingServer(
      () => `${target.origin()}/final`,
    )

    // The entry point is reached over `localhost`; the redirect hop lands on
    // `127.0.0.1`, which the deny list forbids. Only a per-hop check can catch
    // it — the initial url is perfectly acceptable.
    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      forbiddenDomainNames: ['127.0.0.1'],
    })

    // The rejection must name the hop that was refused — the initial url is
    // all that reaches the fetch logger, so without this the operator has no
    // way to tell where the request was redirected to.
    await expect(
      safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
    ).rejects.toSatisfy(
      causedBy(
        `Blocked by url policy (${target.origin()}): Forbidden hostname`,
      ),
    )

    // Load-bearing: an error alone could come from anywhere. An empty request
    // log proves the connection was never made.
    expect(target.requests).toEqual([])
  })

  it('applies the url policy to redirect hops when ssrf protection is disabled', async () => {
    await using target = await recordingServer()
    await using entry = await redirectingServer(
      () => `${target.origin()}/final`,
    )

    // `ssrfProtection: false` relaxes the unicast requirement. It must not
    // silently disable the remaining per-hop checks.
    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      allowPrivateIps: true,
      forbiddenDomainNames: ['127.0.0.1'],
    })

    await expect(
      safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
    ).rejects.toThrow()

    expect(target.requests).toEqual([])
  })

  it('rejects a redirect hop onto a literal ip host', async () => {
    await using target = await recordingServer()
    await using entry = await redirectingServer(
      () => `${target.origin()}/final`,
    )

    // `allowIpHost: false` rejects literal-IP hosts. The entry point is a
    // domain name, so only a per-hop check can see the `127.0.0.1` hop. This
    // stands in for the case the connect-time DNS guard structurally cannot
    // catch: NodeJS performs no lookup for a literal ip.
    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      allowIpHost: false,
      forbiddenDomainNames: [],
    })

    await expect(
      safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
    ).rejects.toThrow()

    expect(target.requests).toEqual([])
  })

  it('rejects a redirect hop whose path makes the url protocol-relative', async () => {
    await using target = await recordingServer()
    // A pathname beginning with `//` is protocol-relative. A per-hop check that
    // resolves the path against the origin therefore discards the origin and
    // judges the path as if it were the host: this hop must be attributed to
    // `127.0.0.1`, not to `evil.example.com`.
    await using entry = await redirectingServer(
      () => `${target.origin()}//evil.example.com/final`,
    )

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      allowIpHost: false,
      forbiddenDomainNames: [],
    })

    await expect(
      safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
    ).rejects.toSatisfy(
      causedBy(`Blocked by url policy (${target.origin()}): Invalid hostname`),
    )

    expect(target.requests).toEqual([])
  })

  it('rejects a protocol-relative redirect hop onto a bracketed IPv6 host', async () => {
    await using target = await recordingServer()
    // Same shape, with an IPv6 literal: the brackets `URL` keeps in `hostname`
    // are what the ip checks match on, so the hop must stay attributed to
    // `[::1]`. Nothing needs to listen there — the hop is refused before a
    // connection is attempted.
    await using entry = await redirectingServer(
      () => `${target.origin('[::1]')}//evil.example.com/final`,
    )

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      allowIpHost: false,
      forbiddenDomainNames: [],
    })

    await expect(
      safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
    ).rejects.toSatisfy(
      causedBy(
        `Blocked by url policy (${target.origin('[::1]')}): Invalid hostname`,
      ),
    )

    expect(target.requests).toEqual([])
  })

  it('rejects a forbidden domain on the initial url', async () => {
    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      forbiddenDomainNames: ['example.com'],
    })

    await expect(
      safeFetch('http://example.com/', { redirect: 'follow' }),
    ).rejects.toSatisfy(
      causedBy(
        'Blocked by url policy (http://example.com): Forbidden hostname',
      ),
    )
  })

  test.each([
    { note: 'a data: url', url: 'data:text/plain,hi' },
    { note: 'a blob: url', url: 'blob:https://atproto.com/x' },
  ])('rejects $note by default', async ({ url }) => {
    await using safeFetch = createSafeFetch()

    await expect(safeFetch(url, { redirect: 'follow' })).rejects.toThrow(
      'Forbidden protocol',
    )
  })

  it('serves a data: url with allowData', async () => {
    await using safeFetch = createSafeFetch({ allowData: true })

    const res = await safeFetch('data:text/plain,hi', { redirect: 'follow' })
    expect(await res.text()).toBe('hi')
  })

  it('bounds the decoded size of a compressed body', async () => {
    // 1 MiB of zeros gzips to about 1 kB: under the limit as received.
    const body = gzipSync(Buffer.alloc(1024 * 1024))
    await using server = await startServer((_req, res) => {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
      })
      res.end(body)
    })

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      maxResponseSize: 64 * 1024,
    })

    const res = await safeFetch(server.origin('localhost'), {
      redirect: 'error',
    })
    await expect(res.arrayBuffer()).rejects.toThrow('Response too large')
  })

  it('fails a response that a peer drips past the timeout', async () => {
    // A chunk every 100 ms: neither headersTimeout nor bodyTimeout expires.
    await using server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      const timer = setInterval(() => res.write('.'), 100)
      res.on('close', () => clearInterval(timer))
    })

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      timeout: 500,
    })

    const res = await safeFetch(server.origin('localhost'), {
      redirect: 'error',
    })
    await expect(res.text()).rejects.toThrow()
  })

  it('replays the request body across a 307 redirect', async () => {
    await using target = await recordingServer()
    await using entry = await redirectingServer(
      () => `${target.origin()}/final`,
      307,
    )

    await using safeFetch = createSafeFetch({
      ssrfProtection: false,
      forbiddenDomainNames: [],
    })

    const res = await safeFetch(`${entry.origin('localhost')}/start`, {
      redirect: 'follow',
      method: 'POST',
      body: '{"replayed":true}',
      headers: { 'content-type': 'application/json' },
    })

    expect(res.status).toBe(200)
    expect(target.requests).toEqual(['POST /final {"replayed":true}'])
  })

  describe('redirect: "follow" with ssrf protection', () => {
    test.each<{
      note: string
      location: string
      zone: Record<string, string[]>
      reason: string
    }>([
      {
        note: 'to http',
        location: 'http://hop.custom.com/final',
        zone: {},
        reason:
          'Blocked by url policy (http://hop.custom.com): Forbidden protocol "http:"',
      },
      {
        note: 'to a loopback ip',
        location: 'https://127.0.0.1/final',
        zone: {},
        reason:
          'Blocked by url policy (https://127.0.0.1): Hostname is a non-unicast address',
      },
      {
        note: 'to a private ip',
        location: 'https://10.0.0.1/final',
        zone: {},
        reason:
          'Blocked by url policy (https://10.0.0.1): Hostname is a non-unicast address',
      },
      {
        note: 'to a link-local ip',
        location: 'https://169.254.169.254/latest/meta-data',
        zone: {},
        reason:
          'Blocked by url policy (https://169.254.169.254): Hostname is a non-unicast address',
      },
      {
        note: 'to an ipv6 loopback ip',
        location: 'https://[::1]/final',
        zone: {},
        reason:
          'Blocked by url policy (https://[::1]): Hostname is a non-unicast address',
      },
      {
        note: 'to a custom port',
        location: 'https://hop.custom.com:8443/final',
        zone: {},
        reason:
          'Blocked by url policy (https://hop.custom.com:8443): Custom https: ports not allowed',
      },
      {
        note: 'to a default forbidden domain name',
        location: 'https://www.example.com/final',
        zone: {},
        reason:
          'Blocked by url policy (https://www.example.com): Forbidden hostname',
      },
      {
        note: 'to a hostname resolving to a private ip',
        location: 'https://internal.custom.com/final',
        zone: { 'internal.custom.com': ['10.0.0.1'] },
        reason: 'Hostname resolved to non-unicast address',
      },
      {
        note: 'to a hostname resolving to a public and a loopback ip',
        location: 'https://mixed.custom.com/final',
        zone: { 'mixed.custom.com': ['93.184.215.14', '127.0.0.1'] },
        reason: 'Hostname resolved to non-unicast address',
      },
    ])('rejects a redirect $note', async ({ location, zone, reason }) => {
      using _resolvers = stubResolvers(zone)
      await using entry = await recordingServer((req, res) => {
        res.writeHead(302, { location }).end()
      })
      await using routed = routeOrigin('https://pds.custom.com', entry)

      // The library defaults: http, custom ports and non-unicast addresses
      // are all refused.
      await using safeFetch = createSafeFetch({ fetch: routed.fetch })

      await expect(
        safeFetch('https://pds.custom.com/start', { redirect: 'follow' }),
      ).rejects.toSatisfy(causedBy(reason))

      // The entry point was reached: the rejection is the redirect hop's.
      expect(entry.requests).toEqual(['GET /start '])
    })
  })

  describe('redirect responses', () => {
    it('passes the origin of every hop to checkUrl, and stops at the one it refuses', async () => {
      await using target = await recordingServer()
      await using middle = await recordingServer((_req, res) => {
        res.writeHead(302, { location: `${target.origin()}/final` }).end()
      })
      await using entry = await redirectingServer(
        () => `${middle.origin()}/middle`,
      )

      const checkUrl = vi.fn((url: URL) =>
        url.origin === target.origin() ? 'Not this one' : undefined,
      )
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
        checkUrl,
      })

      await expect(
        safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'follow' }),
      ).rejects.toSatisfy(
        causedBy(`Blocked by url policy (${target.origin()}): Not this one`),
      )

      expect(checkUrl.mock.calls.map(([url]) => url.origin)).toEqual([
        entry.origin('localhost'),
        middle.origin(),
        target.origin(),
      ])
      expect(middle.requests).toEqual(['GET /middle '])
      expect(target.requests).toEqual([])
    })

    it('returns a redirect response as is with redirect: "manual", and does not request its location', async () => {
      await using target = await recordingServer()
      await using entry = await redirectingServer(
        () => `${target.origin()}/final`,
      )

      // The location is forbidden: it is neither checked nor requested.
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: ['127.0.0.1'],
      })

      const res = await safeFetch(`${entry.origin('localhost')}/start`, {
        redirect: 'manual',
      })

      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe(`${target.origin()}/final`)
      expect(target.requests).toEqual([])
    })

    it('fails on a redirect response with redirect: "error", and does not request its location', async () => {
      await using target = await recordingServer()
      await using entry = await redirectingServer(
        () => `${target.origin()}/final`,
      )

      // The location is allowed: the redirect mode alone refuses it.
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
      })

      await expect(
        safeFetch(`${entry.origin('localhost')}/start`, { redirect: 'error' }),
      ).rejects.toSatisfy(causedBy('unexpected redirect'))

      expect(target.requests).toEqual([])
    })

    it('refuses a request without a redirect mode, before it is sent', async () => {
      await using entry = await recordingServer()

      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
      })

      await expect(
        safeFetch(`${entry.origin('localhost')}/start`),
      ).rejects.toThrow('Request redirect must be "error" or "manual"')

      expect(entry.requests).toEqual([])
    })

    it('checks the hops of an implicit redirect with allowImplicitRedirect', async () => {
      await using target = await recordingServer()
      await using entry = await redirectingServer(
        () => `${target.origin()}/final`,
      )

      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: ['127.0.0.1'],
        allowImplicitRedirect: true,
      })

      await expect(
        safeFetch(`${entry.origin('localhost')}/start`),
      ).rejects.toSatisfy(
        causedBy(
          `Blocked by url policy (${target.origin()}): Forbidden hostname`,
        ),
      )

      expect(target.requests).toEqual([])
    })
  })

  describe('custom lookup', () => {
    it('applies the unicast check to its result', async () => {
      await using target = await recordingServer()
      using lookup = loopbackLookup()

      await using safeFetch = createSafeFetch({
        allowHttp: true,
        allowCustomPort: true,
        forbiddenDomainNames: [],
        lookup,
      })

      await expect(
        safeFetch(`${target.origin('custom.com')}/final`, {
          redirect: 'error',
        }),
      ).rejects.toSatisfy(causedBy('Hostname resolved to non-unicast address'))

      expect(lookup).toHaveBeenCalled()
      expect(target.requests).toEqual([])
    })

    it('is used as is when private ips are allowed', async () => {
      await using target = await recordingServer()
      using lookup = loopbackLookup()

      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
        lookup,
      })

      const res = await safeFetch(`${target.origin('custom.com')}/final`, {
        redirect: 'error',
      })

      expect(res.status).toBe(200)
      expect(lookup).toHaveBeenCalled()
      expect(target.requests).toEqual(['GET /final '])
    })
  })

  describe('default lookup', () => {
    it('is a dns.Resolver', async () => {
      await using target = await recordingServer()
      using resolvers = stubResolvers({ 'custom.com': ['127.0.0.1'] })

      await using safeFetch = createSafeFetch({
        allowHttp: true,
        allowCustomPort: true,
        forbiddenDomainNames: [],
      })

      await expect(
        safeFetch(`${target.origin('custom.com')}/final`, {
          redirect: 'error',
        }),
      ).rejects.toSatisfy(causedBy('Hostname resolved to non-unicast address'))

      expect(resolvers.resolve4).toHaveBeenCalledWith('custom.com')
      expect(target.requests).toEqual([])
    })

    it('is dns.lookup when private ips are allowed', async () => {
      await using target = await recordingServer()
      using resolvers = stubResolvers({})

      // Local services are commonly named in /etc/hosts, which only
      // `dns.lookup` reads.
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
      })

      const res = await safeFetch(`${target.origin('localhost')}/final`, {
        redirect: 'error',
      })

      expect(res.status).toBe(200)
      expect(target.requests).toEqual(['GET /final '])
      expect(resolvers.resolve4).not.toHaveBeenCalled()
      expect(resolvers.resolve6).not.toHaveBeenCalled()
    })
  })

  describe('disposal', () => {
    it('can be disposed of more than once', async () => {
      await using safeFetch = createSafeFetch()

      await safeFetch[Symbol.asyncDispose]()
      await expect(safeFetch[Symbol.asyncDispose]()).resolves.toBeUndefined()
    })

    it('can be disposed of concurrently', async () => {
      await using safeFetch = createSafeFetch()

      await expect(
        Promise.all([
          safeFetch[Symbol.asyncDispose](),
          safeFetch[Symbol.asyncDispose](),
        ]),
      ).resolves.toEqual([undefined, undefined])
    })

    it('destroys the dispatcher', async () => {
      await using target = await recordingServer()
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
      })

      const res = await safeFetch(`${target.origin()}/final`, {
        redirect: 'error',
      })
      await expect(res.text()).resolves.toBe('final')

      await safeFetch[Symbol.asyncDispose]()

      await expect(
        safeFetch(`${target.origin()}/final`, { redirect: 'error' }),
      ).rejects.toSatisfy(causedBy('The client is destroyed'))
      expect(target.requests).toHaveLength(1)
    })

    it('aborts requests in flight', async () => {
      let onRequest!: () => void
      const received = new Promise<void>((resolve) => (onRequest = resolve))
      // Never responds: disposal must not wait for the request to complete.
      await using target = await startServer(() => onRequest())
      await using safeFetch = createSafeFetch({
        ssrfProtection: false,
        forbiddenDomainNames: [],
      })

      const pending = safeFetch(`${target.origin()}/`, { redirect: 'error' })
      await received

      await safeFetch[Symbol.asyncDispose]()

      await expect(pending).rejects.toSatisfy(
        causedBy('The client is destroyed'),
      )
    })
  })
})

/**
 * A fetch for {@link createSafeFetch}'s `fetch` option that serves `origin`
 * from a local test server, through an unguarded agent, and dispatches every
 * other request (each redirect hop) through the guarded dispatcher it is
 * handed. It stands in for a public entry point, which ssrf protection would
 * otherwise refuse to reach on the loopback interface.
 */
function routeOrigin(origin: string, server: TestServer) {
  const Agent = {
    6: Undici6Agent,
    7: Undici7Agent,
    8: Undici8Agent,
  }[Number(process.versions.undici?.split('.')[0])]
  assert(Agent, `unsupported undici version ${process.versions.undici}`)
  type Dispatching = Pick<Dispatcher, 'dispatch'>
  const instance = new Agent()
  // The agent of the undici major that Node.js bundles, as it receives the
  // handlers of the global fetch(), which the types of undici 8 do not
  // describe.
  const agent = instance as unknown as Dispatching

  const fetch: typeof globalThis.fetch = (input, init) => {
    const guarded = (init as { dispatcher: Dispatching }).dispatcher
    const dispatcher: Dispatching = {
      dispatch: (opts, handler) =>
        new URL(String(opts.origin)).origin === origin
          ? agent.dispatch({ ...opts, origin: server.origin() }, handler)
          : guarded.dispatch(opts, handler),
    }
    return globalThis.fetch(input, { ...init, dispatcher } as RequestInit)
  }

  return {
    fetch,
    [Symbol.asyncDispose]: () => instance.destroy(),
  }
}

/**
 * A lookup that resolves every hostname to the loopback address the test
 * servers listen on.
 */
function loopbackLookup() {
  return vi.fn<LookupFunction>((_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
    else callback(null, '127.0.0.1', 4)
  })
}

function causedBy(message: string) {
  return (err: unknown) => {
    expect(err).toBeInstanceOf(TypeError)
    expect((err as TypeError).cause).toBeInstanceOf(Error)
    expect(((err as TypeError).cause as Error).message).toBe(message)
    return true
  }
}
