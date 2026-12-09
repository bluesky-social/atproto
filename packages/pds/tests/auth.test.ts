import { createHash, createHmac, randomUUID } from 'node:crypto'
import { request as undiciRequest } from 'undici'
import { assert, describe, expect, vi } from 'vitest'
import { JWT_SECRET, SeedClient, TestPds } from '@atproto/dev-env'
import {
  JwkError,
  JwsKey,
  base64urlEncode,
  decodeJwtUnverified,
} from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import { pdsLogger } from '../dist/logger.js'
import { createRefreshToken } from '../src/account-manager/helpers/auth.js'
import { noAppViewTest } from './_fixtures.js'

const HMAC_HASHES = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' }

type ForgeOptions = {
  header?: { typ: string; alg: keyof typeof HMAC_HASHES }
  /** Merged over the claims of a valid access token */
  claims?: Record<string, unknown>
  /** Seconds added to "iat" (now) */
  iatOffset?: number
  /** Appended to the token */
  suffix?: string
}

/**
 * Forges a legacy access token as earlier releases signed them: an HMAC over
 * the UTF-8 bytes of the PDS_JWT_SECRET dev-env runs the PDS with.
 */
const forgeAccessToken = (
  { aud, sub }: { aud: string; sub: string },
  {
    header = { typ: 'at+jwt', alg: 'HS256' },
    claims,
    iatOffset = 0,
    suffix = '',
  }: ForgeOptions = {},
) => {
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    scope: 'com.atproto.access',
    aud,
    sub,
    iat: now + iatOffset,
    exp: now + 600,
    ...claims,
  }
  const b64 = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = `${b64(header)}.${b64(payload)}`
  const signature = createHmac(
    HMAC_HASHES[header.alg],
    Buffer.from(JWT_SECRET, 'utf8'),
  )
    .update(input)
    .digest('base64url')
  return `${input}.${signature}${suffix}`
}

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
  // Nadia, whose session tokens the 'legacy session tokens' tests read, and in
  // whose name they sign their own.
  .extend('nadia', { scope: 'file' }, async ({ sessions }) =>
    sessions.createAccount({
      handle: 'nadia.test',
      email: 'nadia@test.com',
      password: 'password',
    }),
  )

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
      const { jti } = decodeJwtUnverified(res.refreshJwt).payload
      if (typeof jti !== 'string') {
        throw new Error('undefined jti on refresh token')
      }
      return jti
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

    const token0 = decodeJwtUnverified(account.refreshJwt).payload
    const token1 = decodeJwtUnverified(refresh1.refreshJwt).payload
    const token2 = decodeJwtUnverified(refresh2.refreshJwt).payload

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
    const token = decodeJwtUnverified(account.refreshJwt).payload

    // Update expiration (i.e. grace period) to end immediately
    const refreshUpdated = await db.db
      .updateTable('refresh_token')
      .set({ expiresAt: new Date().toISOString() })
      .where('id', '=', String(token.jti))
      .executeTakeFirst()
    expect(Number(refreshUpdated.numUpdatedRows)).toEqual(1)

    // Token can no longer be used
    const refreshAgain = refreshSession(account.refreshJwt)
    await expect(refreshAgain).rejects.toThrow('Token has been revoked')

    // Ensure that token was cleaned-up
    const refreshInfo = await db.db
      .selectFrom('refresh_token')
      .selectAll()
      .where('id', '=', String(token.jti))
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
      expiresInSec: -1,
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

  describe('token and key faults', () => {
    it('answers a malformed Bearer token with a 4xx, not a 500', async ({
      network,
    }) => {
      const res = await fetch(
        `${network.pds.url}/xrpc/com.atproto.repo.uploadBlob`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer garbage',
            'content-type': 'text/plain',
          },
          body: 'hello',
        },
      )
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: 'InvalidToken',
      })
    })

    it('answers a legacy token with a 500 when our key fails', async ({
      network,
      sessions: { createAccount, getSession },
    }) => {
      const account = await createAccount({
        handle: 'kyle.test',
        email: 'kyle@test.com',
        password: 'password',
      })
      // The HS256 key that also verifies legacy tokens
      using _verifyJwt = vi
        .spyOn(network.pds.ctx.accountManager.jwtKey, 'verifyJwt')
        .mockRejectedValue(new JwkError('stubbed key fault'))
      await expect(getSession(account.accessJwt)).rejects.toMatchObject({
        status: 500,
      })
    })

    it('answers an OAuth resource request with a 500 when our key fails', async ({
      network,
      sessions: { createAccount },
    }) => {
      const account = await createAccount({
        handle: 'lena.test',
        email: 'lena@test.com',
        password: 'password',
      })
      const { oauthVerifier } = network.pds.ctx.authVerifier
      const [key] = oauthVerifier.keyset
      assert(key instanceof JwsKey)

      const path = '/xrpc/com.atproto.server.getSession'
      // Any HS256 token reaches the key: the legacy access token will do.
      const token = account.accessJwt
      const dpopKey = await generateKey(['ES256'])
      const request = async () => {
        const proof = await dpopKey.createJwt(
          { alg: 'ES256', typ: 'dpop+jwt', jwk: dpopKey.bareJwk! },
          {
            htm: 'GET',
            htu: `${network.pds.ctx.cfg.service.publicUrl}${path}`,
            iat: Math.floor(Date.now() / 1000),
            jti: randomUUID(),
            nonce: oauthVerifier.nextDpopNonce(),
            ath: base64urlEncode(createHash('sha256').update(token).digest()),
          },
        )
        const res = await fetch(`${network.pds.url}${path}`, {
          headers: { authorization: `DPoP ${token}`, dpop: proof },
        })
        return res.status
      }

      // Not an OAuth access token: refused as such while the key works
      await expect(request()).resolves.toBe(401)

      // Keyset.verifyJwt() verifies with the key's verifyJws()
      using _verifyJws = vi
        .spyOn(key, 'verifyJws')
        .mockRejectedValue(new JwkError('stubbed key fault'))
      await expect(request()).resolves.toBe(500)
    })
  })

  // @NOTE Sessions live across releases: tokens minted by one must keep
  // verifying in the next, byte for byte.
  describe('legacy session tokens', () => {
    it('mints them with the header and claims of earlier releases', async ({
      network,
      nadia,
    }) => {
      const aud = network.pds.ctx.cfg.service.did

      const access = decodeJwtUnverified(nadia.accessJwt)
      expect(access.header).toEqual({ typ: 'at+jwt', alg: 'HS256' })
      const accessIat = access.payload.iat
      assert(typeof accessIat === 'number')
      expect(Number.isInteger(accessIat)).toBe(true)
      expect(access.payload).toEqual({
        scope: 'com.atproto.access',
        aud,
        sub: nadia.did,
        iat: accessIat,
        exp: accessIat + 7200,
      })

      const refresh = decodeJwtUnverified(nadia.refreshJwt)
      expect(refresh.header).toEqual({ typ: 'refresh+jwt', alg: 'HS256' })
      const refreshIat = refresh.payload.iat
      assert(typeof refreshIat === 'number')
      expect(Number.isInteger(refreshIat)).toBe(true)
      expect(refresh.payload).toEqual({
        scope: 'com.atproto.refresh',
        aud,
        sub: nadia.did,
        jti: expect.any(String),
        iat: refreshIat,
        exp: refreshIat + 7776000,
      })
    })

    it.for([
      { note: 'issued now' },
      // Within the 60 s allowed for clock skew
      { note: 'issued 30 s in the future', iatOffset: 30 },
    ] satisfies ({ note: string } & ForgeOptions)[])(
      'accepts a token signed as earlier releases did, $note',
      async (options, { network, nadia, sessions: { getSession } }) => {
        const aud = network.pds.ctx.cfg.service.did
        const token = forgeAccessToken({ aud, sub: nadia.did }, options)
        await expect(getSession(token)).resolves.toMatchObject({
          did: nadia.did,
        })
      },
    )

    it.for([
      { note: 'signed with HS512', header: { typ: 'at+jwt', alg: 'HS512' } },
      { note: 'signed with HS384', header: { typ: 'at+jwt', alg: 'HS384' } },
      // JSON.stringify() leaves out undefined members
      { note: 'without "exp"', claims: { exp: undefined } },
      { note: 'issued 120 s in the future', iatOffset: 120 },
      // The signature decodes to the same bytes with or without it
      { note: 'with base64 padding', suffix: '=' },
    ] satisfies ({ note: string } & ForgeOptions)[])(
      'refuses a token $note',
      async (options, { network, nadia }) => {
        const aud = network.pds.ctx.cfg.service.did
        const token = forgeAccessToken({ aud, sub: nadia.did }, options)
        const res = await fetch(
          `${network.pds.url}/xrpc/com.atproto.server.getSession`,
          { headers: { authorization: `Bearer ${token}` } },
        )
        expect(res.status).toBe(400)
        await expect(res.json()).resolves.toEqual({
          error: 'InvalidToken',
          message: 'Token could not be verified',
        })
      },
    )
  })

  it('starts with a PDS_JWT_SECRET shorter than 32 bytes, and warns', async ({
    network,
  }) => {
    // The service code logs through the built PDS's loggers
    using warn = vi.spyOn(pdsLogger, 'warn')
    await using pds = await TestPds.create({
      didPlcUrl: network.plc.url,
      jwtSecret: 'jwt-secret',
    })
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('PDS_JWT_SECRET is shorter than 32 bytes'),
    )

    const agent = pds.getAgent()
    const { data: account } = await agent.com.atproto.server.createAccount({
      handle: 'mona.test',
      email: 'mona@test.com',
      password: 'password',
    })
    const { data: session } = await agent.com.atproto.server.getSession(
      {},
      { headers: SeedClient.getHeaders(account.accessJwt) },
    )
    expect(session.did).toBe(account.did)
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
