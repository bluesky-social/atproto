import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { launch } from 'puppeteer'
import { describe, expect } from 'vitest'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import {
  Client,
  XrpcAuthenticationError,
  XrpcResponseError,
} from '@atproto/lex'
import {
  NodeOAuthClient,
  type OAuthSession,
  buildAtprotoLoopbackClientMetadata,
  requestLocalLock,
} from '@atproto/oauth-client-node'
import { com } from '../src/lexicons/index.js'
import { PageHelper } from './_puppeteer.js'

const languages = ['fr-BE', 'fr', 'en-US', 'en']

const mapStore = <V>() => {
  const map = new Map<string, V>()
  return {
    get: async (key: string) => map.get(key),
    set: async (key: string, value: V) => {
      map.set(key, value)
    },
    del: async (key: string) => {
      map.delete(key)
    },
  }
}

const it = noAppViewTest
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('browser', { scope: 'file' }, async ({}, { onCleanup }) => {
    const browser = await launch({ browser: 'chrome' })
    onCleanup(() => browser.close())
    return browser
  })
  // Serves the OAuth client's redirect URI: `next()` resolves with the
  // parameters of the next redirect.
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('redirect', { scope: 'file' }, async ({}, { onCleanup }) => {
    let onRedirect: ((params: URLSearchParams) => void) | undefined

    const redirectServer = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      onRedirect?.(url.searchParams)
      onRedirect = undefined
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
    })
    redirectServer.listen(0, '127.0.0.1')
    await once(redirectServer, 'listening')
    onCleanup(async () => {
      redirectServer.closeAllConnections()
      await redirectServer[Symbol.asyncDispose]()
    })
    const { port } = redirectServer.address() as AddressInfo

    return {
      uri: `http://127.0.0.1:${port}/callback`,
      next: () =>
        new Promise<URLSearchParams>((resolve) => {
          onRedirect = resolve
        }),
    }
  })
  // alice's account, and an OAuth session of hers with and without the status
  // scope, each authorized through the browser.
  .extend(
    'alice',
    { scope: 'file' },
    async ({ network, browser, redirect }) => {
      const sc = network.getSeedClient()
      await sc.createAccount('alice', {
        email: 'alice@test.com',
        handle: 'alice.test',
        password: 'alice-pass',
      })

      const authorize = async (scope: string): Promise<OAuthSession> => {
        const oauthClient = new NodeOAuthClient({
          clientMetadata: buildAtprotoLoopbackClientMetadata({
            scope,
            redirect_uris: [redirect.uri],
          }),
          allowHttp: true,
          handleResolver: network.pds.url,
          plcDirectoryUrl: network.plc.url,
          requestLock: requestLocalLock,
          stateStore: mapStore(),
          sessionStore: mapStore(),
        })

        const authorizeUrl = await oauthClient.authorize('alice.test')

        const redirected = redirect.next()

        await using page = await PageHelper.from(browser, { languages })

        await page.goto(authorizeUrl)

        await page.assertTitle('Connexion')
        await page.typeInInput('password', 'alice-pass')
        await page.clickOnText('Se connecter')

        await page.assertTitle('Autoriser')

        await page.navigationClick('Autoriser')

        const { session } = await oauthClient.callback(await redirected)
        return session
      }

      const unscopedSession = await authorize('atproto')
      const scopedSession = await authorize(
        'atproto account:status?action=manage',
      )

      return {
        sc,
        did: sc.dids.alice,
        unscopedClient: new Client(unscopedSession),
        scopedClient: new Client(scopedSession),
      }
    },
  )

describe('account deactivation over OAuth', () => {
  it('rejects deactivation when the session lacks the status scope', async ({
    alice: { unscopedClient },
  }) => {
    await expect(
      unscopedClient.xrpc(com.atproto.server.deactivateAccount, { body: {} }),
    ).rejects.toMatchObject({
      constructor: XrpcResponseError,
      error: 'ScopeMissingError',
      message: expect.stringContaining('account:status?action=manage'),
    })
  })

  it('rejects reactivation over OAuth with a message pointing at the account page', async ({
    alice: { scopedClient },
  }) => {
    await expect(
      scopedClient.xrpc(com.atproto.server.activateAccount),
    ).rejects.toMatchObject({
      constructor: XrpcResponseError,
      message: expect.stringContaining('account management page'),
    })
  })

  it('deactivates the account when the status scope is granted', async ({
    network,
    alice: { sc, did: alice, scopedClient },
  }) => {
    const agent = network.pds.getAgent()
    await agent.com.atproto.server.createAppPassword(
      { name: 'before-deactivation' },
      { encoding: 'application/json', headers: sc.getHeaders(alice) },
    )

    await scopedClient.xrpc(com.atproto.server.deactivateAccount, { body: {} })
    await network.processAll()

    const status = await agent.com.atproto.sync.getRepoStatus({ did: alice })
    expect(status.data).toEqual({
      did: alice,
      active: false,
      status: 'deactivated',
    })
  })

  it('revokes app passwords on OAuth deactivation', async ({
    network,
    alice: { did: alice },
  }) => {
    await expect(
      network.pds.ctx.accountManager.listAppPasswords(alice),
    ).resolves.toEqual([])
  })

  it('revokes the OAuth session that performed the deactivation', async ({
    alice: { scopedClient },
  }) => {
    await expect(
      scopedClient.xrpc(com.atproto.server.getSession),
    ).rejects.toMatchObject({
      constructor: XrpcAuthenticationError,
      response: expect.objectContaining({ status: 401 }),
    })
  })
})
