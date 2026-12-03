import { once } from 'node:events'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import express, { type Application } from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { describe, expect } from 'vitest'
import {
  type AppBskyUnspeccedGetOnboardingSuggestedUsersSkeleton,
  ids,
} from '@atproto/api'
import type { SeedClient } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import type { DidString, HandleString } from '@atproto/syntax'

type User = {
  id: string
  did: DidString
  email: string
  handle: HandleString
  password: string
  displayName: string
  description: string
  selfLabels: undefined
}

function createUser(name: string): User {
  return {
    id: name,
    // @ts-ignore overwritten below
    did: undefined,
    email: `${name}@test.com`,
    handle: `${name}.test`,
    password: `${name}-pass`,
    displayName: name,
    description: `hi im ${name}`,
    selfLabels: undefined,
  }
}

const users = {
  suggestedUser: createUser('suggested-user'),
  viewer: createUser('viewer'),
  viewerBlocker: createUser('viewer-blocker'),
  followedUser: createUser('followed-user'),
}

async function seed(sc: SeedClient) {
  const u = structuredClone(users)

  for (const [key, user] of Object.entries(u)) {
    await sc.createAccount(key, user)
    u[key].did = sc.dids[key]
  }

  await sc.block(u.viewerBlocker.did, u.suggestedUser.did)
  await sc.follow(u.viewer.did, u.followedUser.did)

  await sc.network.processAll()

  return { users: u }
}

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
      suggestionsUrl: mockServer.url,
      suggestionsApiKey: 'test',
    },
  }))
  // The seed returns the users the tests read.
  .extend('seededUsers', { scope: 'file' }, async ({ network }) => {
    const result = await seed(network.getSeedClient())
    return result.users
  })

describe('getSuggestedOnboardingUsers', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe(`basic handling`, () => {
    it.beforeAll(({ mockServer, seededUsers }) => {
      mockServer.mockedDids.set('suggestedUser', seededUsers.suggestedUser.did)
      return () => {
        mockServer.mockedDids.delete('suggestedUser')
      }
    })

    it(`returns users for non-blocking viewer`, async ({
      network,
      seededUsers,
    }) => {
      const agent = network.bsky.getAgent()
      const { data } =
        await agent.app.bsky.unspecced.getSuggestedOnboardingUsers(undefined, {
          headers: await network.serviceHeaders(
            seededUsers.viewer.did,
            ids.AppBskyUnspeccedGetSuggestedOnboardingUsers,
          ),
        })
      const actor = data.actors.find(
        (a) => a.did === seededUsers.suggestedUser.did,
      )
      expect(actor).toBeDefined()
    })

    it(`does not return user if blocked by viewer`, async ({
      network,
      seededUsers,
    }) => {
      const agent = network.bsky.getAgent()
      const { data } =
        await agent.app.bsky.unspecced.getSuggestedOnboardingUsers(undefined, {
          headers: await network.serviceHeaders(
            seededUsers.viewerBlocker.did,
            ids.AppBskyUnspeccedGetSuggestedOnboardingUsers,
          ),
        })
      const actor = data.actors.find(
        (a) => a.did === seededUsers.suggestedUser.did,
      )
      expect(actor).not.toBeDefined()
    })

    it(`does not return users that viewer already follows`, async ({
      network,
      mockServer,
      seededUsers,
    }) => {
      const agent = network.bsky.getAgent()
      mockServer.mockedDids.set('followedUser', seededUsers.followedUser.did)
      const { data } =
        await agent.app.bsky.unspecced.getSuggestedOnboardingUsers(undefined, {
          headers: await network.serviceHeaders(
            seededUsers.viewer.did,
            ids.AppBskyUnspeccedGetSuggestedOnboardingUsers,
          ),
        })
      const actor = data.actors.find(
        (a) => a.did === seededUsers.followedUser.did,
      )
      expect(actor).not.toBeDefined()
      mockServer.mockedDids.delete('followedUser')
    })
  })
})

class MockServer implements AsyncDisposable {
  app: Application
  server: Server
  terminator: HttpTerminator

  mockedDids = new Map<string, string>()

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
      '/xrpc/app.bsky.unspecced.getOnboardingSuggestedUsersSkeleton',
      (req, res) => {
        const skeleton: AppBskyUnspeccedGetOnboardingSuggestedUsersSkeleton.OutputSchema =
          {
            dids: Array.from(this.mockedDids.values()),
          }
        return res.json(skeleton)
      },
    )
    return app
  }
}
