import { once } from 'node:events'
import { type AddressInfo, type Server, createServer } from 'node:net'
import { describe, expect, test } from 'vitest'
import { ComAtprotoModerationDefs } from '@atproto/api'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { startServer } from './_util.js'

// Service endpoints are resolved out of DID documents, which are
// user-controlled, so every xrpc() call built from one goes through
// ctx.safeFetch: https-only, unicast-only destinations.
//
// These tests point a DID document's service endpoints at a local server and
// assert that no request leaves the process. The `upstream.requests` assertion
// is the load-bearing one: a rejection alone could come from anywhere, but an
// empty request log proves the fetch never happened.

const appViewDid = 'did:example:appview'

const setupEndpoints = async (
  upstream: { port: number },
  disableSsrfProtection: boolean,
) => {
  await using stack = new AsyncDisposableStack()
  const network = stack.use(
    await TestNetworkNoAppView.create({
      pds: { disableSsrfProtection },
    }),
  )
  const sc = network.getSeedClient()
  await sc.createAccount('reporter', {
    handle: 'reporter.test',
    email: 'reporter@test.com',
    password: 'repo-pass',
  })
  await sc.createAccount('notifsvc', {
    handle: 'notifsvc.test',
    email: 'notifsvc@test.com',
    password: 'serv-pass',
  })

  // Point the service account's DID document at the local upstream.
  const serviceDid = sc.dids.notifsvc
  const endpoint = `http://localhost:${upstream.port}`
  await network.plc
    .getClient()
    .updateData(serviceDid, network.pds.ctx.plcRotationKey, (x) => {
      x.services['bsky_notif'] = {
        type: 'BskyNotificationService',
        endpoint,
      }
      x.services['atproto_labeler'] = {
        type: 'AtprotoLabeler',
        endpoint,
      }
      return x
    })
  const serviceDoc = await network.plc.getClient().getDocument(serviceDid)
  await network.pds.ctx.idResolver.did.cache?.cacheDid(serviceDid, serviceDoc)

  const agent = network.pds.getAgent()
  const headers = sc.getHeaders(sc.dids.reporter)
  const pushInput = {
    serviceDid,
    token: 'tok1',
    platform: 'web' as const,
    appId: 'app1',
  }
  const reportInput = {
    reasonType: ComAtprotoModerationDefs.REASONSPAM,
    reason: 'ssrf probe',
    subject: {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.reporter,
    },
  }

  const disposable = stack.move()
  return {
    [Symbol.asyncDispose]: () => disposable.disposeAsync(),
    registerPush: () =>
      agent.api.app.bsky.notification.registerPush(pushInput, {
        headers,
        encoding: 'application/json',
      }),
    unregisterPush: () =>
      agent.api.app.bsky.notification.unregisterPush(pushInput, {
        headers,
        encoding: 'application/json',
      }),
    createReport: () =>
      agent.api.com.atproto.moderation.createReport(reportInput, {
        headers: {
          ...headers,
          'atproto-proxy': `${serviceDid}#atproto_labeler`,
        },
        encoding: 'application/json',
      }),
  }
}

const setupProxy = async (
  appView: { port: number },
  privateTarget: Server,
  disableSsrfProtection: boolean,
) => {
  await using stack = new AsyncDisposableStack()
  const network = stack.use(
    await TestNetworkNoAppView.create({
      pds: {
        disableSsrfProtection,
        bskyAppViewUrl: `http://localhost:${appView.port}`,
        bskyAppViewDid: appViewDid,
      },
    }),
  )
  const sc = network.getSeedClient()
  await sc.createAccount('alice', {
    handle: 'alice.test',
    email: 'alice@test.com',
    password: 'alice-pass',
  })
  await sc.createAccount('proxysvc', {
    handle: 'proxysvc.test',
    email: 'proxysvc@test.com',
    password: 'proxysvc-pass',
  })

  const alice = sc.dids.alice
  const serviceDid = sc.dids.proxysvc
  const { port } = privateTarget.address() as AddressInfo
  await network.plc
    .getClient()
    .updateData(serviceDid, network.pds.ctx.plcRotationKey, (x) => {
      x.services['atproto_test'] = {
        type: 'AtprotoTest',
        endpoint: `https://127.0.0.1:${port}`,
      }
      return x
    })
  const serviceDoc = await network.plc.getClient().getDocument(serviceDid)
  await network.pds.ctx.idResolver.did.cache?.cacheDid(serviceDid, serviceDoc)

  const headers = sc.getHeaders(alice)
  const get = async (path: string, proxyTo?: string) => {
    const res = await fetch(`${network.pds.url}${path}`, {
      headers: proxyTo ? { ...headers, 'atproto-proxy': proxyTo } : headers,
    })
    await res.arrayBuffer()
    return res.status
  }

  const disposable = stack.move()
  return {
    [Symbol.asyncDispose]: () => disposable.disposeAsync(),
    // Handled by the catchall proxyHandler.
    catchall: (proxyTo?: string) => get('/xrpc/com.example.ok', proxyTo),
    // Handled by a route that calls pipethrough().
    getProfile: (proxyTo?: string) =>
      get(`/xrpc/app.bsky.actor.getProfile?actor=${alice}`, proxyTo),
    alice,
    serviceProxyTo: `${serviceDid}#atproto_test`,
  }
}

const it = test
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('upstream', { scope: 'file' }, async ({}, { onCleanup }) => {
    const requests: string[] = []
    const server = await startServer((req, res) => {
      requests.push(`${req.method} ${req.url}`)
      res.writeHead(200, { 'content-type': 'application/json' })
      // createReport relays the upstream response to the caller, and the PDS
      // validates it against the lexicon in dev mode, so it must be well formed.
      res.end(
        req.url?.endsWith('createReport')
          ? JSON.stringify({
              id: 1,
              reasonType: ComAtprotoModerationDefs.REASONSPAM,
              subject: {
                $type: 'com.atproto.admin.defs#repoRef',
                did: 'did:plc:abcdefghijklmnopqrstuvwx',
              },
              reportedBy: 'did:plc:abcdefghijklmnopqrstuvwx',
              createdAt: new Date().toISOString(),
            })
          : '{}',
      )
    })
    onCleanup(() => server[Symbol.asyncDispose]())
    return { port: server.port, requests }
  })
  .extend(
    'protectedEndpoints',
    { scope: 'file' },
    async ({ upstream }, { onCleanup }) => {
      const ctx = await setupEndpoints(upstream, false)
      onCleanup(() => ctx[Symbol.asyncDispose]())
      return ctx
    },
  )
  .extend(
    'unprotectedEndpoints',
    { scope: 'file' },
    async ({ upstream }, { onCleanup }) => {
      const ctx = await setupEndpoints(upstream, true)
      onCleanup(() => ctx[Symbol.asyncDispose]())
      return ctx
    },
  )
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('appView', { scope: 'file' }, async ({}, { onCleanup }) => {
    const requests: string[] = []
    const server = await startServer((req, res) => {
      requests.push(`${req.method} ${req.url}`)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    onCleanup(() => server[Symbol.asyncDispose]())
    return { port: server.port, requests }
  })
  // A DID document's service endpoint on a private address. It is https so
  // that only the address check, not the protocol check, can refuse it. It
  // counts connections rather than requests because a request that got
  // through would fail the TLS handshake before any HTTP was parsed.
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('privateTarget', { scope: 'file' }, async ({}, { onCleanup }) => {
    const target = {
      server: createServer((socket) => {
        target.connections++
        socket.destroy()
      }).listen(0, '127.0.0.1'),
      connections: 0,
    }
    await once(target.server, 'listening')
    onCleanup(() => target.server[Symbol.asyncDispose]())
    return target
  })
  .extend(
    'protectedProxy',
    { scope: 'file' },
    async ({ appView, privateTarget }, { onCleanup }) => {
      const ctx = await setupProxy(appView, privateTarget.server, false)
      onCleanup(() => ctx[Symbol.asyncDispose]())
      return ctx
    },
  )
  .extend(
    'unprotectedProxy',
    { scope: 'file' },
    async ({ appView, privateTarget }, { onCleanup }) => {
      const ctx = await setupProxy(appView, privateTarget.server, true)
      onCleanup(() => ctx[Symbol.asyncDispose]())
      return ctx
    },
  )

describe('ssrf protection on did-resolved service endpoints', () => {
  it.beforeEach(({ upstream }) => {
    upstream.requests.length = 0
  })

  const settle = (promise: Promise<unknown>) =>
    promise.then(
      () => 'resolved' as const,
      () => 'rejected' as const,
    )

  describe('with ssrf protection enabled', () => {
    it('refuses to send registerPush to a non-unicast endpoint.', async ({
      upstream,
      protectedEndpoints: ctx,
    }) => {
      const outcome = await settle(ctx.registerPush())
      expect(upstream.requests).toEqual([])
      expect(outcome).toBe('rejected')
    })

    it('refuses to send unregisterPush to a non-unicast endpoint.', async ({
      upstream,
      protectedEndpoints: ctx,
    }) => {
      const outcome = await settle(ctx.unregisterPush())
      expect(upstream.requests).toEqual([])
      expect(outcome).toBe('rejected')
    })

    it('refuses to send createReport to a non-unicast endpoint.', async ({
      upstream,
      protectedEndpoints: ctx,
    }) => {
      const outcome = await settle(ctx.createReport())
      expect(upstream.requests).toEqual([])
      expect(outcome).toBe('rejected')
    })
  })

  // Differential control: the same endpoints, the same calls, with the guard
  // turned off. Without this, the tests above could pass for the wrong reason
  // (e.g. a DID document the PDS never managed to resolve) and we would not
  // notice that they had stopped testing anything.
  describe('with ssrf protection disabled', () => {
    it('sends registerPush to the endpoint.', async ({
      upstream,
      unprotectedEndpoints: ctx,
    }) => {
      await ctx.registerPush()
      expect(upstream.requests).toEqual([
        'POST /xrpc/app.bsky.notification.registerPush',
      ])
    })

    it('sends unregisterPush to the endpoint.', async ({
      upstream,
      unprotectedEndpoints: ctx,
    }) => {
      await ctx.unregisterPush()
      expect(upstream.requests).toEqual([
        'POST /xrpc/app.bsky.notification.unregisterPush',
      ])
    })

    it('sends createReport to the endpoint.', async ({
      upstream,
      unprotectedEndpoints: ctx,
    }) => {
      await ctx.createReport()
      expect(upstream.requests).toEqual([
        'POST /xrpc/com.atproto.moderation.createReport',
      ])
    })
  })
})

// The proxy reaches the configured AppView through its own agent, without SSRF
// protection, because the operator sets that URL. Every other proxy target,
// including a DID document's service endpoint, goes through ctx.proxyAgent.
describe('ssrf protection on proxied requests', () => {
  it.beforeEach(({ appView, privateTarget }) => {
    appView.requests.length = 0
    privateTarget.connections = 0
  })

  describe('with ssrf protection enabled', () => {
    it('proxies to the configured AppView at a private address.', async ({
      appView,
      protectedProxy: ctx,
    }) => {
      expect(await ctx.catchall()).toBe(200)
      expect(await ctx.getProfile()).toBe(200)
      expect(appView.requests).toEqual([
        'GET /xrpc/com.example.ok',
        `GET /xrpc/app.bsky.actor.getProfile?actor=${ctx.alice}`,
      ])
    })

    it('proxies to the configured AppView named by the atproto-proxy header.', async ({
      appView,
      protectedProxy: ctx,
    }) => {
      const proxyTo = `${appViewDid}#bsky_appview`
      expect(await ctx.catchall(proxyTo)).toBe(200)
      expect(await ctx.getProfile(proxyTo)).toBe(200)
      expect(appView.requests).toEqual([
        'GET /xrpc/com.example.ok',
        `GET /xrpc/app.bsky.actor.getProfile?actor=${ctx.alice}`,
      ])
    })

    it('refuses to proxy to a DID document endpoint at a private address.', async ({
      privateTarget,
      protectedProxy: ctx,
    }) => {
      expect(await ctx.catchall(ctx.serviceProxyTo)).toBe(502)
      expect(await ctx.getProfile(ctx.serviceProxyTo)).toBe(502)
      expect(privateTarget.connections).toBe(0)
    })
  })

  // Differential control, as above: the same DID document endpoint is reached
  // once the guard is off, so the refusal above is the guard's doing.
  describe('with ssrf protection disabled', () => {
    it('connects to a DID document endpoint at a private address.', async ({
      privateTarget,
      unprotectedProxy: ctx,
    }) => {
      await ctx.catchall(ctx.serviceProxyTo)
      expect(privateTarget.connections).toBe(1)
      await ctx.getProfile(ctx.serviceProxyTo)
      expect(privateTarget.connections).toBe(2)
    })
  })
})
