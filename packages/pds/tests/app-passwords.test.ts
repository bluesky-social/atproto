import { describe, expect } from 'vitest'
import { decodeJwtUnverified } from '@atproto/jwk'
import { com } from '../src/lexicons/index.js'
import { noAppViewTestWithSeed } from './_fixtures.js'

const it = noAppViewTestWithSeed(async (sc) => {
  const { network } = sc
  // Create a Jane account with 2FA enabled:
  const jane = await sc.createAccount('jane', {
    email: 'jane@test.com',
    handle: 'jane.test',
    password: 'jane-pass',
  })

  const confirmationToken =
    await network.pds.ctx.accountManager.createEmailToken(
      jane.did,
      'confirm_email',
    )

  await network.pds.ctx.accountManager.confirmEmail(
    jane.did,
    jane.email,
    confirmationToken,
  )

  await network.pds.ctx.accountManager.enableEmailAuthFactor({
    did: jane.did,
  })
})
  // Alice's agent, logged in with her account password.
  .extend('accntAgent', { scope: 'file' }, async ({ network }) => {
    const accntAgent = network.pds.getAgent()
    await accntAgent.createAccount({
      handle: 'alice.test',
      email: 'alice@test.com',
      password: 'alice-pass',
    })
    return accntAgent
  })
  // Agents that tests log in with alice's app passwords, for later tests.
  .extend('appAgent', { scope: 'file' }, ({ network }) =>
    network.pds.getAgent(),
  )
  .extend('priviAgent', { scope: 'file' }, ({ network }) =>
    network.pds.getAgent(),
  )
  .extend(
    'appPasswords',
    { scope: 'file' },
    () => ({}) as { appPass: string; privilegedAppPass: string },
  )

describe('app_passwords', () => {
  it('creates an app-specific password', async ({
    accntAgent,
    appPasswords,
  }) => {
    const res = await accntAgent.api.com.atproto.server.createAppPassword({
      name: 'test-pass',
    })
    expect(res.data.name).toBe('test-pass')
    expect(res.data.privileged).toBe(false)
    appPasswords.appPass = res.data.password
  })

  it('creates a privileged app-specific password', async ({
    accntAgent,
    appPasswords,
  }) => {
    const res = await accntAgent.api.com.atproto.server.createAppPassword({
      name: 'privi-pass',
      privileged: true,
    })
    expect(res.data.name).toBe('privi-pass')
    expect(res.data.privileged).toBe(true)
    appPasswords.privilegedAppPass = res.data.password
  })

  it('creates a session with an app-specific password', async ({
    accntAgent,
    appAgent,
    priviAgent,
    appPasswords,
  }) => {
    const { appPass, privilegedAppPass } = appPasswords
    const res1 = await appAgent.login({
      identifier: 'alice.test',
      password: appPass,
    })
    expect(res1.data.did).toEqual(accntAgent.session?.did)
    const res2 = await priviAgent.login({
      identifier: 'alice.test',
      password: privilegedAppPass,
    })
    expect(res2.data.did).toEqual(accntAgent.session?.did)
  })

  it('creates a session with an app-specific password when the account has 2FA enabled', async ({
    network,
    sc,
  }) => {
    const janeAgent = network.pds.getAgent()
    const jane = sc.accounts[sc.dids.jane]
    // account-password login IS challenged, confirm 2FA is genuinely on:
    await expect(
      janeAgent.api.com.atproto.server.createSession({
        identifier: 'jane.test',
        password: 'jane-pass',
      }),
    ).rejects.toMatchObject({ error: 'AuthFactorTokenRequired' })

    // Attempt a login with an app password instead, no challenge:
    const res = await janeAgent.api.com.atproto.server.createAppPassword(
      {
        name: 'test-pass',
      },
      {
        headers: sc.getHeaders(jane.did),
      },
    )
    expect(res.data.name).toBe('test-pass')
    expect(res.data.privileged).toBe(false)
    const janeAppPass = res.data.password
    const res1 = await janeAgent.login({
      identifier: 'jane.test',
      password: janeAppPass,
    })
    expect(res1.data.did).toEqual(jane.did)
  })

  it('creates an access token for an app with a restricted scope', ({
    appAgent,
    priviAgent,
  }) => {
    const decoded = decodeJwtUnverified(appAgent.session?.accessJwt ?? '')
    expect(decoded.payload.scope).toEqual('com.atproto.appPass')

    const decodedPrivi = decodeJwtUnverified(
      priviAgent.session?.accessJwt ?? '',
    )
    expect(decodedPrivi.payload.scope).toEqual('com.atproto.appPassPrivileged')
  })

  it('allows actions to be performed from app', async ({
    appAgent,
    priviAgent,
  }) => {
    await appAgent.api.app.bsky.feed.post.create(
      {
        repo: appAgent.assertDid,
      },
      {
        text: 'Testing testing',
        createdAt: new Date().toISOString(),
      },
    )
    await priviAgent.api.app.bsky.feed.post.create(
      {
        repo: priviAgent.assertDid,
      },
      {
        text: 'testing again',
        createdAt: new Date().toISOString(),
      },
    )
  })

  it('restricts full access actions', async ({ appAgent, priviAgent }) => {
    const attempt1 = appAgent.api.com.atproto.server.createAppPassword({
      name: 'another-one',
    })
    await expect(attempt1).rejects.toThrow('Bad token scope')
    const attempt2 = priviAgent.api.com.atproto.server.createAppPassword({
      name: 'another-one',
    })
    await expect(attempt2).rejects.toThrow('Bad token scope')
  })

  it('restricts privileged app password actions', async ({ appAgent }) => {
    const attempt = appAgent.api.chat.bsky.convo.listConvos({})
    await expect(attempt).rejects.toThrow('Bad token method')
  })

  it('restricts chat methods outside the installed PDS lexicons', async ({
    appAgent,
  }) => {
    const attempt = appAgent.api.chat.bsky.convo.acceptConvo({
      convoId: 'unused',
    })
    await expect(attempt).rejects.toThrow('Bad token method')
  })

  const privilegedMethodCases = [
    com.atproto.server.createAccount.$lxm,
    com.atproto.server.createAccount.$lxm.toLowerCase(),
    'chat.bsky.futureMethod',
    'CHAT.BSKY.CONVO.FUTUREMETHOD',
  ]

  it.for(privilegedMethodCases)(
    'restricts service auth for %s with a non-privileged app password',
    async (lxm, { network, appAgent }) => {
      const attempt = appAgent.api.com.atproto.server.getServiceAuth({
        aud: network.pds.ctx.cfg.service.did,
        lxm,
      })
      await expect(attempt).rejects.toThrow(
        /insufficient access to request a service auth token for the following method/,
      )
    },
  )

  it.for(privilegedMethodCases)(
    'allows service auth for %s with a privileged app password',
    async (lxm, { network, priviAgent }) => {
      await priviAgent.api.com.atproto.server.getServiceAuth({
        aud: network.pds.ctx.cfg.service.did,
        lxm,
      })
    },
  )

  it.for([
    'chat.bskyish.futureMethod',
    `${com.atproto.server.createAccount.$lxm}Extra`,
  ])(
    'allows service auth for %s with a non-privileged app password',
    async (lxm, { network, appAgent }) => {
      await appAgent.api.com.atproto.server.getServiceAuth({
        aud: network.pds.ctx.cfg.service.did,
        lxm,
      })
    },
  )

  it('persists scope across refreshes', async ({ network, appAgent }) => {
    const session = await appAgent.api.com.atproto.server.refreshSession(
      undefined,
      {
        headers: {
          authorization: `Bearer ${appAgent.session?.refreshJwt}`,
        },
      },
    )

    // allows any access auth
    await appAgent.api.app.bsky.feed.post.create(
      {
        repo: appAgent.assertDid,
      },
      {
        text: 'Testing testing',
        createdAt: new Date().toISOString(),
      },
      {
        authorization: `Bearer ${session.data.accessJwt}`,
      },
    )

    // allows privileged app passwords or higher
    const priviAttempt = appAgent.api.com.atproto.server.getServiceAuth({
      aud: network.pds.ctx.cfg.service.did,
      lxm: 'com.atproto.server.createAccount',
    })
    await expect(priviAttempt).rejects.toThrow(
      /insufficient access to request a service auth token for the following method/,
    )

    // allows only full access auth
    const fullAttempt = appAgent.api.com.atproto.server.createAppPassword(
      {
        name: 'another-one',
      },
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${session.data.accessJwt}` },
      },
    )
    await expect(fullAttempt).rejects.toThrow('Bad token scope')
  })

  it('persists privileged scope across refreshes', async ({
    network,
    priviAgent,
  }) => {
    const session = await priviAgent.api.com.atproto.server.refreshSession(
      undefined,
      {
        headers: {
          authorization: `Bearer ${priviAgent.session?.refreshJwt}`,
        },
      },
    )

    // allows any access auth
    await priviAgent.api.app.bsky.feed.post.create(
      {
        repo: priviAgent.assertDid,
      },
      {
        text: 'Testing testing',
        createdAt: new Date().toISOString(),
      },
      {
        authorization: `Bearer ${session.data.accessJwt}`,
      },
    )

    // allows privileged app passwords or higher
    await priviAgent.api.com.atproto.server.getServiceAuth({
      aud: network.pds.ctx.cfg.service.did,
    })

    // allows only full access auth
    const attempt = priviAgent.api.com.atproto.server.createAppPassword(
      {
        name: 'another-one',
      },
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${session.data.accessJwt}` },
      },
    )
    await expect(attempt).rejects.toThrow('Bad token scope')
  })

  it('lists available app-specific passwords', async ({ appAgent }) => {
    const res = await appAgent.api.com.atproto.server.listAppPasswords()
    expect(res.data.passwords.length).toBe(2)
    expect(res.data.passwords[0].name).toEqual('privi-pass')
    expect(res.data.passwords[0].privileged).toEqual(true)
    expect(res.data.passwords[1].name).toEqual('test-pass')
    expect(res.data.passwords[1].privileged).toEqual(false)
  })

  it('revokes an app-specific password', async ({ appAgent }) => {
    await appAgent.api.com.atproto.server.revokeAppPassword({
      name: 'test-pass',
    })
  })

  it('no longer allows session refresh after revocation', async ({
    appAgent,
  }) => {
    const attempt = appAgent.api.com.atproto.server.refreshSession(undefined, {
      headers: {
        authorization: `Bearer ${appAgent.session?.refreshJwt}`,
      },
    })
    await expect(attempt).rejects.toThrow('Token has been revoked')
  })

  it('no longer allows session creation after revocation', async ({
    network,
    appPasswords,
  }) => {
    const { appPass } = appPasswords
    const newAgent = network.pds.getAgent()
    const attempt = newAgent.login({
      identifier: 'alice.test',
      password: appPass,
    })
    await expect(attempt).rejects.toThrow('Invalid identifier or password')
  })
})
