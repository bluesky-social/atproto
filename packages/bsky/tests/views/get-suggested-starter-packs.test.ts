import { once } from 'node:events'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import express, { type Application } from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { describe, expect } from 'vitest'
import {
  type AppBskyUnspeccedGetSuggestedStarterPacksSkeleton,
  ids,
} from '@atproto/api'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { starterPacksSeed } from '../seed/get-suggested-starter-packs.js'

const it = networkTest
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('mockServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const mockServer = new MockServer()
    await mockServer.listen()
    onCleanup(() => mockServer.stop())
    return mockServer
  })
  .extend('networkOptions', { scope: 'file' }, ({ mockServer }) => ({
    bsky: {
      irisUrl: mockServer.url,
      irisApiKey: 'test',
    },
  }))
  // The seed returns the users and starter packs the tests read.
  .extend('seed', { scope: 'file' }, async ({ network }) =>
    starterPacksSeed(network.getSeedClient()),
  )
  .extend('users', { scope: 'file' }, ({ seed }) => seed.users)
  .extend('starterpacks', { scope: 'file' }, ({ seed }) => seed.starterpacks)

describe('getSuggestedStarterPacks', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe(`basic handling`, () => {
    it.beforeAll(({ mockServer, users, starterpacks }) => {
      const pack = Object.values(starterpacks[users.creator.did])[0]
      mockServer.mockedStarterPackUris.set('a', pack.ref.uriStr)
      return () => {
        mockServer.mockedStarterPackUris.delete('a')
      }
    })

    it(`returns pack for non-blocking user`, async ({ network, users }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.unspecced.getSuggestedStarterPacks(
        undefined,
        {
          headers: await network.serviceHeaders(
            users.viewer.did,
            ids.AppBskyUnspeccedGetSuggestedStarterPacks,
          ),
        },
      )
      const sp = data.starterPacks[0]
      expect(sp).toBeDefined()
    })

    it(`does not return pack if creator blocked by viewer`, async ({
      network,
      users,
    }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.unspecced.getSuggestedStarterPacks(
        undefined,
        {
          headers: await network.serviceHeaders(
            users.viewerBlocker.did,
            ids.AppBskyUnspeccedGetSuggestedStarterPacks,
          ),
        },
      )
      const sp = data.starterPacks[0]
      expect(sp).not.toBeDefined()
    })
  })
})

class MockServer implements AsyncDisposable {
  app: Application
  server: Server
  terminator: HttpTerminator

  mockedStarterPackUris = new Map<
    string,
    AppBskyUnspeccedGetSuggestedStarterPacksSkeleton.OutputSchema['starterPacks'][0]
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
    app.get(
      '/xrpc/app.bsky.unspecced.getSuggestedStarterPacksSkeleton',
      (req, res) => {
        const skeleton: AppBskyUnspeccedGetSuggestedStarterPacksSkeleton.OutputSchema =
          {
            starterPacks: Array.from(this.mockedStarterPackUris.values()),
          }
        return res.json(skeleton)
      },
    )
    return app
  }
}
