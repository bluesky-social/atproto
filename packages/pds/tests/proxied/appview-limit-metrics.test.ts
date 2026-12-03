import { once } from 'node:events'
import http from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, test, vi } from 'vitest'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { events } from '../../dist/events.js'

// @NOTE The PDS runs from dist, so these spy on the events instance it reports
// to. How each event reaches its OTEL instrument is unit tested in
// src/events.test.ts.
const it = test
  .extend(
    'grantedEvents',
    { scope: 'file', auto: true },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    ({}, { onCleanup }) => {
      const grantedEvents = vi.spyOn(events, 'appViewRequestGranted')
      onCleanup(() => grantedEvents.mockRestore())
      return grantedEvents
    },
  )
  .extend(
    'rejectedEvents',
    { scope: 'file', auto: true },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    ({}, { onCleanup }) => {
      const rejectedEvents = vi.spyOn(events, 'appViewRequestRejected')
      onCleanup(() => rejectedEvents.mockRestore())
      return rejectedEvents
    },
  )
  // The fake AppView of both networks below
  .extend(
    'appview',
    { scope: 'file' },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    async ({}, { onCleanup }) => {
      const answer = (res: http.ServerResponse) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{}')
      }
      const appview = {
        // Responses the fake AppView is holding open
        held: [] as http.ServerResponse[],
        holding: false,
        arrivals: 0,
        releaseAll: () => {
          appview.holding = false
          for (const res of appview.held.splice(0)) answer(res)
        },
      }
      const server = http.createServer((_req, res) => {
        appview.arrivals++
        if (appview.holding) appview.held.push(res)
        else answer(res)
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close()
        throw new Error('expected a TCP address')
      }
      onCleanup(async () => {
        server.closeAllConnections()
        await server[Symbol.asyncDispose]()
      })
      return Object.assign(appview, { url: `http://127.0.0.1:${address.port}` })
    },
  )
  .extend(
    'unlimitedNetwork',
    { scope: 'file' },
    async ({ appview }, { onCleanup }) => {
      const network = await createNetwork(appview.url, false)
      onCleanup(async () => {
        // Answers held requests, so that closing the network doesn't wait on them
        appview.releaseAll()
        await network.close()
      })
      return network
    },
  )
  .extend(
    'limitedNetwork',
    { scope: 'file' },
    async ({ appview }, { onCleanup }) => {
      const network = await createNetwork(appview.url, true)
      onCleanup(async () => {
        // Answers held requests, so that closing the network doesn't wait on them
        appview.releaseAll()
        await network.close()
      })
      return network
    },
  )
  // The network with the limit enabled or not
  .extend(
    'networkFor',
    { scope: 'file' },
    ({ unlimitedNetwork, limitedNetwork }) =>
      (enabled: boolean) =>
        enabled ? limitedNetwork : unlimitedNetwork,
  )

describe.each([false, true])(
  'PDS AppView request limit metrics (enabled: %s)',
  (enabled) => {
    it.beforeEach(({ grantedEvents, rejectedEvents, appview }) => {
      grantedEvents.mockClear()
      rejectedEvents.mockClear()
      appview.arrivals = 0
    })

    it('records the wait of a request sent to the AppView', async ({
      grantedEvents,
      appview,
      networkFor,
    }) => {
      const network = networkFor(enabled)
      const res = await getRemoteRecord(network)
      expect(res.status).toBe(200)
      await res.text()

      expect(appview.arrivals).toBe(1)
      expect(grantedEvents.mock.calls).toEqual(enabled ? [[{ waitMs: 0 }]] : [])
    })

    // resolveHandle asks the AppView with ctx.bskyAppView.client, not through
    // the proxy agent, for a handle this PDS does not host.
    it("records the wait of a handler's own request to the AppView", async ({
      grantedEvents,
      appview,
      networkFor,
    }) => {
      const network = networkFor(enabled)
      const url = new URL(
        '/xrpc/com.atproto.identity.resolveHandle',
        network.pds.url,
      )
      url.searchParams.set('handle', 'bob.example.com')
      await (await fetch(url)).text()

      expect(appview.arrivals).toBe(1)
      expect(grantedEvents.mock.calls).toEqual(enabled ? [[{ waitMs: 0 }]] : [])
    })

    if (enabled) {
      it('counts a request the limit turned away', async ({
        rejectedEvents,
        appview,
        networkFor,
      }) => {
        const network = networkFor(enabled)
        appview.holding = true
        const inFlight = getRemoteRecord(network)
        // The one slot is taken once the fake AppView holds the first request
        const deadline = Date.now() + 10_000
        while (appview.held.length === 0) {
          if (Date.now() > deadline) throw new Error('AppView got no request')
          await sleep(10)
        }

        const rejected = await getRemoteRecord(network)
        expect(rejected.status).toBe(429)
        await rejected.text()

        expect(rejectedEvents.mock.calls).toEqual([[{ reason: 'queue_full' }]])

        appview.releaseAll()
        await (await inFlight).text()
      })
    }
  },
)

/** A network whose PDS sends to the AppView at `appviewUrl`. */
function createNetwork(
  appviewUrl: string,
  enabled: boolean,
): Promise<TestNetworkNoAppView> {
  return TestNetworkNoAppView.create({
    pds: {
      bskyAppViewUrl: appviewUrl,
      bskyAppViewDid: 'did:example:fakeappview',
      bskyAppViewMaxRequestsPerSecond: 0,
      bskyAppViewMaxConcurrentRequests: enabled ? 1 : 0,
      bskyAppViewMaxQueuedRequests: 0,
      bskyAppViewMaxQueueMs: 60_000,
    },
  })
}

// Needs no account: the PDS forwards it to the AppView for a repo it does
// not host.
function getRemoteRecord(network: TestNetworkNoAppView) {
  const url = new URL('/xrpc/com.atproto.repo.getRecord', network.pds.url)
  url.searchParams.set('repo', 'did:plc:notonthispds')
  url.searchParams.set('collection', 'app.bsky.feed.post')
  url.searchParams.set('rkey', 'abc')
  return fetch(url)
}
