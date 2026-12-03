import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { finished } from 'node:stream/promises'
import { request } from 'undici'
import { describe, expect, onTestFinished } from 'vitest'
import { postsTest } from '@atproto/dev-infra/fixtures'

const it = postsTest

describe('server', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('preserves 404s.', async ({ network }) => {
    const response = await fetch(`${network.bsky.url}/unknown`)
    expect(response.status).toEqual(404)
  })

  it('healthcheck succeeds when database is available.', async ({
    network,
  }) => {
    const response = await fetch(`${network.bsky.url}/xrpc/_health`)
    expect(response.status).toEqual(200)
    await expect(response.json()).resolves.toEqual({ version: 'unknown' })
  })

  // TODO(bsky) check on a different endpoint that accepts json, currently none.
  it.skip('limits size of json input.', async ({ network }) => {
    const response = await fetch(
      `${network.bsky.url}/xrpc/com.atproto.repo.createRecord`,
      {
        method: 'POST',
        body: '"' + 'x'.repeat(150 * 1024) + '"', // ~150kb
        headers: { 'Content-Type': 'application/json' },
      },
    )

    expect(response.status).toEqual(413)
    await expect(response.json()).resolves.toEqual({
      error: 'PayloadTooLargeError',
      message: 'request entity too large',
    })
  })

  it('compresses large json responses', async ({ network, sc }) => {
    const { alice } = sc.dids
    const res = await request(
      `${network.bsky.url}/xrpc/app.bsky.feed.getTimeline`,
      {
        headers: {
          ...(await network.serviceHeaders(alice, 'app.bsky.feed.getTimeline')),
          'accept-encoding': 'gzip',
        },
      },
    )

    await finished(res.body.resume())

    expect(res.headers['content-encoding']).toEqual('gzip')
  })

  it('does not compress small payloads', async ({ network }) => {
    const res = await request(`${network.bsky.url}/xrpc/_health`, {
      headers: { 'accept-encoding': 'gzip' },
    })

    await finished(res.body.resume())

    expect(res.headers['content-encoding']).toBeUndefined()
  })

  // @NOTE The handlers are unit tested in src: these check that the app
  // mounts the sitemap router and registers the XRPC method.
  it('mounts the sitemap router.', async ({ network }) => {
    const response = await fetch(
      `${network.bsky.url}/external/sitemap/users.xml.gz`,
    )
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-type')).toEqual('application/gzip')
  })

  it('serves app.bsky.unspecced.getConfig.', async ({ network }) => {
    const agent = network.bsky.getAgent()
    const res = await agent.app.bsky.unspecced.getConfig()
    expect(res.data).not.toHaveProperty('liveNow')
  })

  it('healthcheck fails when dataplane is unavailable.', async ({
    network,
  }) => {
    const { server } = network.bsky.dataplane
    const { port } = server.address() as AddressInfo
    server.closeAllConnections()
    // @NOTE Not dataplane.destroy(): its terminator only runs once, so the
    // restarted server would be left listening when the network closes.
    await server[Symbol.asyncDispose]()
    // restart dataplane server to allow test suite to cleanup
    onTestFinished(async () => {
      server.listen(port)
      await once(server, 'listening')
    })

    const response = await fetch(`${network.bsky.url}/xrpc/_health`)
    expect(response.status).toEqual(503)
    await expect(response.json()).resolves.toEqual({
      version: 'unknown',
      error: 'Service Unavailable',
    })
  })
})
