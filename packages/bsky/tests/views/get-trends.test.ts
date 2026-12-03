import assert from 'node:assert'
import { once } from 'node:events'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import express, { type Application } from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { describe, expect } from 'vitest'
import { type AppBskyUnspeccedGetTrendsSkeleton, ids } from '@atproto/api'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { trendsSeed } from '../seed/get-trends.js'

const it = networkTest
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('mockTrendServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const mockTrendServer = new MockTrendsServer()
    await mockTrendServer.listen()
    onCleanup(() => mockTrendServer.stop())
    return mockTrendServer
  })
  .extend('networkOptions', { scope: 'file' }, ({ mockTrendServer }) => ({
    bsky: {
      irisUrl: mockTrendServer.url,
    },
  }))
  .extend('users', { scope: 'file' }, async ({ network, mockTrendServer }) => {
    const { users } = await trendsSeed(network.getSeedClient())
    mockTrendServer.mockedTrendSkeletons.set('a', {
      topic: 'a',
      displayName: 'A',
      link: '/test',
      startedAt: new Date().toISOString(),
      postCount: 3,
      dids: [users.posterA.did, users.posterB.did, users.posterC.did],
    })
    return users
  })

describe('getTrends', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe(`basic handling`, () => {
    it(`returns all users for non-blocked user`, async ({ network, users }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.unspecced.getTrends(undefined, {
        headers: await network.serviceHeaders(
          users.viewer.did,
          ids.AppBskyUnspeccedGetTrends,
        ),
      })
      const trendA = data.trends.find((t) => t.topic === 'a')

      assert(trendA)

      expect(trendA.actors.map((a) => a.did)).toEqual([
        users.posterA.did,
        users.posterB.did,
        users.posterC.did,
      ])
    })

    it(`does not return user blocked by viewer`, async ({ network, users }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.unspecced.getTrends(undefined, {
        headers: await network.serviceHeaders(
          users.viewerBlocker.did,
          ids.AppBskyUnspeccedGetTrends,
        ),
      })
      const trendA = data.trends.find((t) => t.topic === 'a')

      assert(trendA)

      expect(trendA.actors.map((a) => a.did)).toEqual([
        users.posterA.did,
        users.posterB.did,
      ])
    })
  })
})

class MockTrendsServer implements AsyncDisposable {
  app: Application
  server: Server
  terminator: HttpTerminator

  mockedTrendSkeletons = new Map<
    string,
    AppBskyUnspeccedGetTrendsSkeleton.OutputSchema['trends'][0]
  >()

  constructor() {
    this.app = this.createApp()
    this.server = createServer(this.app)
    this.terminator = createHttpTerminator({
      server: this.server,
    })
  }

  async listen(port?: number) {
    this.server.listen(port)
    await once(this.server, 'listening')
  }

  async stop() {
    await this.terminator.terminate()
  }

  async [Symbol.asyncDispose]() {
    await this.stop()
  }

  get url() {
    const address = this.server.address() as AddressInfo
    return `http://localhost:${address.port}`
  }

  private createApp() {
    const app = express()
    app.get('/xrpc/app.bsky.unspecced.getTrendsSkeleton', (req, res) => {
      const skeleton: AppBskyUnspeccedGetTrendsSkeleton.OutputSchema = {
        trends: Array.from(this.mockedTrendSkeletons.values()),
      }
      return res.json(skeleton)
    })
    return app
  }
}
