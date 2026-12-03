import * as jose from 'jose'
import { request as undiciRequest } from 'undici'
import { describe, expect, vi } from 'vitest'
import { SeedClient } from '@atproto/dev-env'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import { createRefreshToken } from '../src/account-manager/helpers/auth.js'

const it = noAppViewTest
  .extend(
    'sendMailMock',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      // Catch-all: never actually deliver, but keep recording calls. Per-test
      // spies on the individual mailer methods stay un-stubbed, so the real
      // template still renders into the call this records.
      const sendMailMock = vi
        .spyOn(network.pds.ctx.mailer.transporter, 'sendMail')
        .mockImplementation(async () => {})
      onCleanup(() => sendMailMock.mockRestore())
      return sendMailMock
    },
  )
  .extend('sessions', { scope: 'file' }, ({ network }) => {
    const agent = network.pds.getAgent()

    const createAccount = async (info) => {
      const { data } = await agent.com.atproto.server.createAccount(info)
      return data
    }
    const getSession = async (jwt) => {
      const { data } = await agent.com.atproto.server.getSession(
        {},
        {
          headers: SeedClient.getHeaders(jwt),
        },
      )
      return data
    }
    const createSession = async (info) => {
      const { data } = await agent.com.atproto.server.createSession(info)
      return data
    }
    const deleteSession = async (jwt) => {
      await agent.com.atproto.server.deleteSession(undefined, {
        headers: SeedClient.getHeaders(jwt),
      })
    }
    const refreshSession = async (jwt: string) => {
      const { data } = await agent.com.atproto.server.refreshSession(
        undefined,
        {
          headers: SeedClient.getHeaders(jwt),
        },
      )
      return data
    }

    return {
      createAccount,
      getSession,
      createSession,
      deleteSession,
      refreshSession,
    }
  })
  // Jane, with 2FA enabled, for the tests of 'when 2FA is enabled', which rely
  // on her account without all reading it.
  .extend('jane', { scope: 'file', auto: true }, async ({ network }) => {
    const sc = network.getSeedClient()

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
    return jane
  })

describe('auth', () => {
  it.beforeEach(({ sendMailMock }) => {
    sendMailMock.mockClear()
  })

  it('provides valid access and refresh token on account creation.', async ({
    sessions: { createAccount, getSession, refreshSession },
  }) => {
    const email = 'alice@test.com'
    const account = await createAccount({
      handle: 'alice.test',
      email,
      password: 'password',
    })
    // Valid access token
    const sessionInfo = await getSession(account.accessJwt)
    expect(sessionInfo).toEqual({
      did: account.did,
      handle: account.handle,
      email,
      emailConfirmed: false,
      emailAuthFactor: false,
      active: true,
    })
    // Valid refresh token
    const nextSession = await refreshSession(account.refreshJwt)
    expect(nextSession).toEqual(
      expect.objectContaining({
        did: account.did,
        handle: account.handle,
      }),
    )
  })

  it('provides valid access and refresh token on session creation.', async ({
    sessions: { createAccount, createSession, getSession, refreshSession },
  }) => {
    const email = 'bob@test.com'
    await createAccount({
      handle: 'bob.test',
      email,
      password: 'password',
    })
    const session = await createSession({
      identifier: 'bob.test',
      password: 'password',
    })
    // Valid access token
    const sessionInfo = await getSession(session.accessJwt)
    expect(sessionInfo).toEqual({
      did: session.did,
      handle: session.handle,
      email,
      emailConfirmed: false,
      emailAuthFactor: false,
      active: true,
    })
    // Valid refresh token
    const nextSession = await refreshSession(session.refreshJwt)
    expect(nextSession).toEqual(
      expect.objectContaining({
        did: session.did,
        handle: session.handle,
      }),
    )
  })

  it('allows session creation using email address.', async ({
    sessions: { createSession },
  }) => {
    const session = await createSession({
      identifier: 'bob@TEST.com',
      password: 'password',
    })
    expect(session.handle).toEqual('bob.test')
  })

  it('fails on session creation with a bad password.', async ({
    sessions: { createSession },
  }) => {
    const sessionPromise = createSession({
      identifier: 'bob.test',
      password: 'wrong-pass',
    })
    await expect(sessionPromise).rejects.toThrow(
      'Invalid identifier or password',
    )
  })

  it('returns identical error responses for unknown identifier and known-identifier-with-wrong-password.', async ({
    network,
  }) => {
    const probe = async (info: { identifier: string; password: string }) => {
      const res = await fetch(
        `${network.pds.url}/xrpc/com.atproto.server.createSession`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(info),
        },
      )
      return { status: res.status, body: await res.json() }
    }

    // bob.test was created above with password 'password'.
    const unknownIdentifier = await probe({
      identifier: 'no-such-user.test',
      password: 'any-password',
    })
    const knownIdentifierWrongPassword = await probe({
      identifier: 'bob.test',
      password: 'wrong-password',
    })

    expect(knownIdentifierWrongPassword).toEqual(unknownIdentifier)
    expect(unknownIdentifier).toEqual({
      status: 401,
      body: {
        error: 'AuthenticationRequired',
        message: 'Invalid identifier or password',
      },
    })
  })

  it('returns identical error responses for unknown identifier and known-identifier-with-wrong-password in the OAuth sign-in flow.', async ({
    network,
  }) => {
    const issuer = new URL(network.pds.url)
    const csrfToken = 'a'.repeat(24)
    const probe = async (credentials: {
      identifier: string
      password: string
    }) => {
      // @NOTE We use undici's low-level `request` rather than fetch(),
      // because the WHATWG fetch API treats `sec-fetch-*` as forbidden
      // request headers and silently overwrites them with its own values
      // (notably `sec-fetch-mode: cors` in Node). The endpoint requires
      // `same-origin` here, so we need raw header control.
      const res = await undiciRequest(
        `${issuer.origin}/@atproto/oauth-provider/~api/sign-in`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            // The endpoint restricts fetches to same-origin navigations
            // from either `/oauth/authorize` or `/account[/*]`. Use the
            // first-party `/account` path so we don't need a live OAuth
            // authorization request to exist in the request store.
            'sec-fetch-mode': 'same-origin',
            'sec-fetch-site': 'same-origin',
            origin: issuer.origin,
            referer: `${issuer.origin}/account`,
            'x-csrf-token': csrfToken,
            cookie: `csrf-token=${csrfToken}`,
          },
          body: JSON.stringify({ locale: 'en', ...credentials }),
        },
      )
      return { status: res.statusCode, body: await res.body.json() }
    }

    // bob.test was created above with password 'password'.
    const unknownIdentifier = await probe({
      identifier: 'no-such-user.test',
      password: 'any-password',
    })
    const knownIdentifierWrongPassword = await probe({
      identifier: 'bob.test',
      password: 'wrong-password',
    })

    expect(knownIdentifierWrongPassword).toEqual(unknownIdentifier)
    expect(unknownIdentifier).toEqual({
      status: 400,
      body: {
        error: 'invalid_request',
        error_description: 'Invalid identifier or password',
      },
    })
  })

  it('provides valid access and refresh token on session refresh.', async ({
    sessions: { createAccount, getSession, refreshSession },
  }) => {
    const email = 'carol@test.com'
    const account = await createAccount({
      handle: 'carol.test',
      password: 'password',
      email,
    })
    const session = await refreshSession(account.refreshJwt)
    // Valid access token
    const sessionInfo = await getSession(session.accessJwt)
    expect(sessionInfo).toEqual({
      did: session.did,
      handle: session.handle,
      email,
      emailConfirmed: false,
      emailAuthFactor: false,
      active: true,
    })
    // Valid refresh token
    const nextSession = await refreshSession(session.refreshJwt)
    expect(nextSession).toEqual(
      expect.objectContaining({
        did: session.did,
        handle: session.handle,
      }),
    )
  })

  it('handles racing refreshes', async ({
    sessions: { createAccount, refreshSession },
  }) => {
    const email = 'dan@test.com'
    const account = await createAccount({
      handle: 'dan.test',
      password: 'password',
      email,
    })
    const tokenIdPromises: Promise<string>[] = []
    const doRefresh = async () => {
      const res = await refreshSession(account.refreshJwt)
      const decoded = jose.decodeJwt(res.refreshJwt)
      if (!decoded?.jti) {
        throw new Error('undefined jti on refresh token')
      }
      return decoded.jti
    }
    for (let i = 0; i < 10; i++) {
      tokenIdPromises.push(doRefresh())
    }
    const tokenIds = await Promise.all(tokenIdPromises)
    for (let i = 0; i < 10; i++) {
      expect(tokenIds[i]).toEqual(tokenIds[0])
    }
  })

  it('refresh token provides new token with same id on multiple uses during grace period.', async ({
    sessions: { createAccount, refreshSession },
  }) => {
    const account = await createAccount({
      handle: 'eve.test',
      email: 'eve@test.com',
      password: 'password',
    })
    const refresh1 = await refreshSession(account.refreshJwt)
    const refresh2 = await refreshSession(account.refreshJwt)

    const token0 = jose.decodeJwt(account.refreshJwt)
    const token1 = jose.decodeJwt(refresh1.refreshJwt)
    const token2 = jose.decodeJwt(refresh2.refreshJwt)

    expect(typeof token1?.jti).toEqual('string')
    expect(token1?.jti).toEqual(token2?.jti)
    expect(token1?.jti).not.toEqual(token0?.jti)
    expect(token2?.jti).not.toEqual(token0?.jti)
  })

  it('refresh token is revoked after grace period completes.', async ({
    network,
    sessions: { createAccount, refreshSession },
  }) => {
    const { db } = network.pds.ctx.accountManager
    const account = await createAccount({
      handle: 'evan.test',
      email: 'evan@test.com',
      password: 'password',
    })
    await refreshSession(account.refreshJwt)
    const token = jose.decodeJwt(account.refreshJwt)

    // Update expiration (i.e. grace period) to end immediately
    const refreshUpdated = await db.db
      .updateTable('refresh_token')
      .set({ expiresAt: new Date().toISOString() })
      .where('id', '=', token?.jti ?? '')
      .executeTakeFirst()
    expect(Number(refreshUpdated.numUpdatedRows)).toEqual(1)

    // Token can no longer be used
    const refreshAgain = refreshSession(account.refreshJwt)
    await expect(refreshAgain).rejects.toThrow('Token has been revoked')

    // Ensure that token was cleaned-up
    const refreshInfo = await db.db
      .selectFrom('refresh_token')
      .selectAll()
      .where('id', '=', token?.jti ?? '')
      .executeTakeFirst()
    expect(refreshInfo).toBeUndefined()
  })

  it('refresh token is revoked when session is deleted.', async ({
    sessions: { createAccount, deleteSession, refreshSession },
  }) => {
    const account = await createAccount({
      handle: 'finn.test',
      email: 'finn@test.com',
      password: 'password',
    })
    await deleteSession(account.refreshJwt)
    const refreshDeleted = refreshSession(account.refreshJwt)
    await expect(refreshDeleted).rejects.toThrow('Token has been revoked')
    await deleteSession(account.refreshJwt) // No problem double-revoking a token
  })

  it('access token cannot be used to refresh a session.', async ({
    sessions: { createAccount, refreshSession },
  }) => {
    const account = await createAccount({
      handle: 'gordon.test',
      email: 'gordon@test.com',
      password: 'password',
    })
    const refreshWithAccess = refreshSession(account.accessJwt)
    await expect(refreshWithAccess).rejects.toThrow(
      'Token could not be verified',
    )
  })

  it('expired refresh token cannot be used to refresh a session.', async ({
    network,
    sessions: { createAccount, deleteSession, refreshSession },
  }) => {
    const account = await createAccount({
      handle: 'holga.test',
      email: 'holga@test.com',
      password: 'password',
    })
    const refreshJwt = await createRefreshToken({
      did: account.did,
      jwtKey: network.pds.jwtSecretKey(),
      serviceDid: network.pds.ctx.cfg.service.did,
      expiresIn: -1,
    })
    const refreshExpired = refreshSession(refreshJwt)
    await expect(refreshExpired).rejects.toThrow('Token has expired')
    await deleteSession(refreshJwt) // No problem revoking an expired token
  })

  it('actor takedown disallows fresh session.', async ({
    network,
    sessions: { createAccount, createSession },
  }) => {
    const agent = network.pds.getAgent()
    const account = await createAccount({
      handle: 'iris.test',
      email: 'iris@test.com',
      password: 'password',
    })
    await agent.com.atproto.admin.updateSubjectStatus(
      {
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: account.did,
        },
        takedown: { applied: true },
      },
      {
        encoding: 'application/json',
        headers: { authorization: network.pds.adminAuth() },
      },
    )
    await expect(
      createSession({ identifier: 'iris.test', password: 'password' }),
    ).rejects.toMatchObject({
      error: 'AccountTakedown',
    })
  })

  it('actor takedown disallows refresh session.', async ({
    network,
    sessions: { createAccount, refreshSession },
  }) => {
    const agent = network.pds.getAgent()
    const account = await createAccount({
      handle: 'jared.test',
      email: 'jared@test.com',
      password: 'password',
    })
    await agent.com.atproto.admin.updateSubjectStatus(
      {
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: account.did,
        },
        takedown: { applied: true },
      },
      {
        encoding: 'application/json',
        headers: { authorization: network.pds.adminAuth() },
      },
    )
    await expect(refreshSession(account.refreshJwt)).rejects.toMatchObject({
      error: 'AccountTakedown',
    })
  })

  describe('when 2FA is enabled', () => {
    it('challenges for a 2FA token on session creation', async ({
      sessions: { createSession },
    }) => {
      const sessionPromise = createSession({
        identifier: 'jane.test',
        password: 'jane-pass',
      })
      await expect(sessionPromise).rejects.toThrow(
        'A sign in code has been sent to your email address',
      )
      await expect(sessionPromise).rejects.toMatchObject({
        error: 'AuthFactorTokenRequired',
      })
    })

    it('accepts a 2FA token after challenging on session creation', async ({
      network,
      sendMailMock,
      sessions: { createSession },
      jane,
    }) => {
      using sendSignInAuthFactorMock = vi.spyOn(
        network.pds.ctx.mailer,
        'sendSignInAuthFactor',
      )

      // The challenge itself is the thing that dispatches the code, so it is
      // expected to reject here.
      await expect(
        createSession({ identifier: 'jane.test', password: 'jane-pass' }),
      ).rejects.toMatchObject({ error: 'AuthFactorTokenRequired' })

      expect(sendMailMock).toHaveBeenCalledTimes(1)
      const [params] = sendSignInAuthFactorMock.mock.lastCall!
      // @NOTE `locale: undefined` is the contract, not an oversight:
      // `com.atproto.server.createSession` declares no locale input, so this
      // path deliberately falls back to the default template. The OAuth path
      // (covered in oauth.test.ts) is where a real locale arrives.
      expect(params).toEqual({
        handle: 'jane.test',
        locale: undefined,
        token: expect.any(String),
      })
      const token = params.token

      const session = await createSession({
        identifier: 'jane.test',
        password: 'jane-pass',
        authFactorToken: token,
      })

      expect(session).toEqual(
        expect.objectContaining({
          did: jane.did,
          handle: jane.handle,
          email: jane.email,
          emailConfirmed: true,
          emailAuthFactor: true,
          active: true,
        }),
      )
    })
    it('rejects an invalid 2FA token after challenging on session creation', async ({
      network,
      sessions: { createSession },
      jane,
    }) => {
      using sendSignInAuthFactorMock = vi.spyOn(
        network.pds.ctx.mailer,
        'sendSignInAuthFactor',
      )

      await expect(
        createSession({ identifier: 'jane.test', password: 'jane-pass' }),
      ).rejects.toMatchObject({ error: 'AuthFactorTokenRequired' })

      const [params] = sendSignInAuthFactorMock.mock.lastCall!
      const token = params.token
      expect(token).not.toBe('AAAAA-AAAAA')

      // Attempt 1: deliberately invalid authFactorToken
      const sessionPromise = createSession({
        identifier: 'jane.test',
        password: 'jane-pass',
        authFactorToken: 'AAAAA-AAAAA',
      })
      await expect(sessionPromise).rejects.toThrow('Token is invalid')

      // Attempt 2: with correct authFactorToken
      const sessionPromiseWithValidToken = createSession({
        identifier: 'jane.test',
        password: 'jane-pass',
        authFactorToken: token,
      })
      await expect(sessionPromiseWithValidToken).resolves.toEqual(
        expect.objectContaining({
          did: jane.did,
          handle: jane.handle,
          email: jane.email,
          emailConfirmed: true,
          emailAuthFactor: true,
          active: true,
        }),
      )
    })
  })
})
