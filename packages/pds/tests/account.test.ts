import { assert, describe, expect, vi } from 'vitest'
import { type AtpAgent, ComAtprotoServerResetPassword } from '@atproto/api'
import * as crypto from '@atproto/crypto'
import { isDidString } from '@atproto/lex'
import type { DidString } from '@atproto/syntax'
import { noAppViewTest } from './_fixtures.js'

const email = 'alice@test.com'
const handle = 'alice.test'
const password = 'test123'
const passwordAlt = 'test456'
const minsToMs = 60 * 1000

const it = noAppViewTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      pds: {
        contactEmailAddress: 'abuse@example.com',
        termsOfServiceUrl: 'https://example.com/tos',
        privacyPolicyUrl: 'https://example.com/privacy-policy',
        blobUploadLimit: 123_456,
      },
    },
  )
  // One agent for the file: a test sets the authorization header that later
  // tests send.
  .extend('agent', { scope: 'file' }, ({ network }) => network.pds.getAgent())
  .extend(
    'sendMailMock',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      const sendMailMock = vi
        .spyOn(network.pds.ctx.mailer.transporter, 'sendMail')
        .mockImplementation(async () => {})
      onCleanup(() => sendMailMock.mockRestore())
      return sendMailMock
    },
  )
  // The account of `email`, `handle` and `password`, once created.
  .extend(
    'alice',
    { scope: 'file' },
    () => ({}) as { did: DidString; jwt: string },
  )

const tryHandle = async (agent: AtpAgent, handle: string) => {
  await agent.api.com.atproto.server.createAccount({
    email: 'john@test.com',
    handle,
    password: 'test123',
  })
}

describe('account', () => {
  it.beforeEach(async ({ sendMailMock }) => {
    // Catch-all: never actually send, but keep recording calls for assertions.
    sendMailMock.mockClear()
  })

  it('serves the accounts system config', async ({ agent }) => {
    const res = await agent.api.com.atproto.server.describeServer({})
    expect(res.data.inviteCodeRequired).toBe(false)
    expect(res.data.availableUserDomains[0]).toBe('.test')
    expect(typeof res.data.inviteCodeRequired).toBe('boolean')
    expect(res.data.blobUploadLimit).toBe(123_456)
    expect(res.data.links?.privacyPolicy).toBe(
      'https://example.com/privacy-policy',
    )
    expect(res.data.links?.termsOfService).toBe('https://example.com/tos')
    expect(res.data.contact?.email).toBe('abuse@example.com')
  })

  it('fails on invalid handles', async ({ agent }) => {
    const promise = agent.api.com.atproto.server.createAccount({
      email: 'bad-handle@test.com',
      handle: 'did:bad-handle.test',
      password: 'asdf',
    })
    await expect(promise).rejects.toMatchObject({
      error: 'InvalidRequest',
      message: expect.stringContaining('handle'),
      // - Input/handle must be a valid handle
    })
  })

  describe('email validation', () => {
    it('succeeds on allowed emails', async ({ agent }) => {
      const promise = agent.api.com.atproto.server.createAccount({
        email: 'ok-email@gmail.com',
        handle: 'ok-email.test',
        password: 'asdf',
      })
      await expect(promise).resolves.toBeTruthy()
    })

    it('fails on disallowed emails', async ({ agent }) => {
      const promise = agent.api.com.atproto.server.createAccount({
        email: 'bad-email@disposeamail.com',
        handle: 'bad-email.test',
        password: 'asdf',
      })
      await expect(promise).rejects.toMatchObject({
        error: 'InvalidRequest',
        message: expect.stringContaining('email'),
        // - This email address is not supported, please use a different email.
      })
    })
  })

  it('creates an account', async ({ agent, alice }) => {
    const res = await agent.api.com.atproto.server.createAccount({
      email,
      handle,
      password,
    })

    expect(typeof res.data.accessJwt).toBe('string')
    assert(isDidString(res.data.did), 'Did is not a valid DidString')
    expect(res.data.handle).toEqual(handle)

    alice.did = res.data.did
    alice.jwt = res.data.accessJwt
  })

  it('generates a properly formatted PLC DID', async ({ network, alice }) => {
    const idResolver = network.pds.ctx.idResolver
    const { did } = alice
    const didData = await idResolver.did.resolveAtprotoData(did)
    const signingKey = await network.pds.ctx.actorStore.keypair(did)

    expect(didData.did).toBe(did)
    expect(didData.handle).toBe(handle)
    expect(didData.signingKey).toBe(signingKey.did())
    expect(didData.pds).toBe(network.pds.url)
  })

  it('allows a custom set recovery key', async ({ network, agent }) => {
    const ctx = network.pds.ctx
    const recoveryKey = (await crypto.P256Keypair.create()).did()
    const res = await agent.api.com.atproto.server.createAccount({
      email: 'custom-recovery@test.com',
      handle: 'custom-recovery.test',
      password: 'custom-recovery',
      recoveryKey,
    })

    const didData = await ctx.plcClient.getDocumentData(res.data.did)

    expect(didData.rotationKeys).toEqual([
      recoveryKey,
      ctx.cfg.identity.recoveryDidKey,
      ctx.plcRotationKey.did(),
    ])
  })

  // @NOTE currently disabled until we allow a user to resver a keypair before migration
  // it('allows a user to bring their own DID', async () => {
  //   const userKey = await crypto.Secp256k1Keypair.create()
  //   const handle = 'byo-did.test'
  //   const did = await ctx.plcClient.createDid({
  //     signingKey: ctx.repoSigningKey.did(),
  //     handle,
  //     rotationKeys: [
  //       userKey.did(),
  //       ctx.cfg.identity.recoveryDidKey ?? '',
  //       ctx.plcRotationKey.did(),
  //     ],
  //     pds: network.pds.url,
  //     signer: userKey,
  //   })

  //   const res = await agent.api.com.atproto.server.createAccount({
  //     email: 'byo-did@test.com',
  //     handle,
  //     did,
  //     password: 'byo-did-pass',
  //   })

  //   expect(res.data.handle).toEqual(handle)
  //   expect(res.data.did).toEqual(did)
  // })

  // it('requires that the did a user brought be correctly set up for the server', async () => {
  //   const userKey = await crypto.Secp256k1Keypair.create()
  //   const baseDidInfo = {
  //     signingKey: ctx.repoSigningKey.did(),
  //     handle: 'byo-did.test',
  //     rotationKeys: [
  //       userKey.did(),
  //       ctx.cfg.identity.recoveryDidKey ?? '',
  //       ctx.plcRotationKey.did(),
  //     ],
  //     pds: ctx.cfg.service.publicUrl,
  //     signer: userKey,
  //   }
  //   const baseAccntInfo = {
  //     email: 'byo-did@test.com',
  //     handle: 'byo-did.test',
  //     password: 'byo-did-pass',
  //   }

  //   const did1 = await ctx.plcClient.createDid({
  //     ...baseDidInfo,
  //     handle: 'different-handle.test',
  //   })
  //   const attempt1 = agent.api.com.atproto.server.createAccount({
  //     ...baseAccntInfo,
  //     did: did1,
  //   })
  //   await expect(attempt1).rejects.toThrow(
  //     'provided handle does not match DID document handle',
  //   )

  //   const did2 = await ctx.plcClient.createDid({
  //     ...baseDidInfo,
  //     pds: 'https://other-pds.com',
  //   })
  //   const attempt2 = agent.api.com.atproto.server.createAccount({
  //     ...baseAccntInfo,
  //     did: did2,
  //   })
  //   await expect(attempt2).rejects.toThrow(
  //     'DID document pds endpoint does not match service endpoint',
  //   )

  //   const did3 = await ctx.plcClient.createDid({
  //     ...baseDidInfo,
  //     rotationKeys: [userKey.did()],
  //   })
  //   const attempt3 = agent.api.com.atproto.server.createAccount({
  //     ...baseAccntInfo,
  //     did: did3,
  //   })
  //   await expect(attempt3).rejects.toThrow(
  //     'PLC DID does not include service rotation key',
  //   )

  //   const did4 = await ctx.plcClient.createDid({
  //     ...baseDidInfo,
  //     signingKey: userKey.did(),
  //   })
  //   const attempt4 = agent.api.com.atproto.server.createAccount({
  //     ...baseAccntInfo,
  //     did: did4,
  //   })
  //   await expect(attempt4).rejects.toThrow(
  //     'DID document signing key does not match service signing key',
  //   )
  // })

  it('allows administrative email updates', async ({
    network,
    agent,
    alice,
  }) => {
    const ctx = network.pds.ctx
    const { did } = alice
    await agent.api.com.atproto.admin.updateAccountEmail(
      {
        account: handle,
        email: 'alIce-NEw@teST.com',
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )

    const accnt = await ctx.accountManager.getAccount(handle)
    expect(accnt?.email).toBe('alice-new@test.com')

    await agent.api.com.atproto.admin.updateAccountEmail(
      {
        account: did,
        email,
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )

    const accnt2 = await ctx.accountManager.getAccount(handle)
    expect(accnt2?.email).toBe(email)
  })

  it('disallows duplicate email addresses and handles', async ({ agent }) => {
    const email = 'bob@test.com'
    const handle = 'bob.test'
    const password = 'test123'
    await agent.api.com.atproto.server.createAccount({
      email,
      handle,
      password,
    })

    await expect(
      agent.api.com.atproto.server.createAccount({
        email: email.toUpperCase(),
        handle: 'carol.test',
        password,
      }),
    ).rejects.toThrow('Email already taken: BOB@TEST.COM')

    await expect(
      agent.api.com.atproto.server.createAccount({
        email: 'carol@test.com',
        handle: handle.toUpperCase(),
        password,
      }),
    ).rejects.toThrow('Handle already taken: bob.test')
  })

  it('disallows the email and handle of a deactivated account', async ({
    agent,
  }) => {
    const email = 'dan@test.com'
    const handle = 'dan.test'
    const password = 'test123'
    const { data: account } = await agent.api.com.atproto.server.createAccount({
      email,
      handle,
      password,
    })

    await agent.api.com.atproto.server.deactivateAccount(
      {},
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${account.accessJwt}` },
      },
    )

    await expect(
      agent.api.com.atproto.server.createAccount({
        email: 'erin@test.com',
        handle,
        password,
      }),
    ).rejects.toThrow(`Handle already taken: ${handle}`)

    await expect(
      agent.api.com.atproto.server.createAccount({
        email,
        handle: 'erin.test',
        password,
      }),
    ).rejects.toThrow(`Email already taken: ${email}`)
  })

  it('validates input through lexicon schema', async ({ agent }) => {
    for (const invalidHandle of [
      'did:john',
      'jo_hn.test',
      'jo!hn.test',
      'jo%hn.test',
      'jo&hn.test',
      'jo*hn.test',
      'jo|hn.test',
      'jo:hn.test',
      'jo/hn.test',
    ]) {
      await expect(tryHandle(agent, invalidHandle)).rejects.toMatchObject({
        error: 'InvalidRequest',
        message: expect.stringContaining('handle'),
      })
    }
  })

  it('disallows improperly formatted handles', async ({ agent }) => {
    await expect(tryHandle(agent, 'j.test')).rejects.toMatchObject({
      error: 'InvalidHandle',
      message: 'Handle too short',
    })
    await expect(
      tryHandle(agent, 'jayromy-johnber12345678910.test'),
    ).rejects.toMatchObject({
      error: 'InvalidHandle',
      message: 'Handle too long',
    })
  })

  it('disallows reserved handles', async ({ agent }) => {
    await expect(tryHandle(agent, 'john.bsky.io')).rejects.toMatchObject({
      error: 'UnsupportedDomain',
      message: 'Not a supported handle domain',
    })
  })

  it('disallows reserved handles', async ({ agent }) => {
    await expect(tryHandle(agent, 'about.test')).rejects.toMatchObject({
      error: 'HandleNotAvailable',
      message: 'Reserved handle',
    })
    await expect(tryHandle(agent, 'atp.test')).rejects.toMatchObject({
      error: 'HandleNotAvailable',
      message: 'Reserved handle',
    })
  })

  it('handles racing signups for same handle', async ({ agent }) => {
    const COUNT = 10

    let successes = 0
    let failures = 0
    const promises: Promise<unknown>[] = []
    for (let i = 0; i < COUNT; i++) {
      const attempt = async () => {
        try {
          await agent.api.com.atproto.server.createAccount({
            email: `matching@test.com`,
            handle: `matching.test`,
            password: `password`,
          })
          successes++
        } catch (err) {
          failures++
        }
      }
      promises.push(attempt())
    }
    await Promise.all(promises)
    expect(successes).toBe(1)
    expect(failures).toBe(9)
  })

  it('fails on unauthenticated requests', async ({ agent }) => {
    await expect(agent.api.com.atproto.server.getSession({})).rejects.toThrow()
  })

  it('logs in', async ({ agent, alice }) => {
    const { did } = alice
    const res = await agent.api.com.atproto.server.createSession({
      identifier: handle,
      password,
    })
    alice.jwt = res.data.accessJwt
    expect(typeof alice.jwt).toBe('string')
    expect(res.data.handle).toBe('alice.test')
    expect(res.data.did).toBe(did)
    expect(res.data.email).toBe(email)
  })

  it('can perform authenticated requests', async ({ agent, alice }) => {
    const { did, jwt } = alice
    // @TODO each test should be able to run independently & concurrently
    agent.api.setHeader('authorization', `Bearer ${jwt}`)
    const res = await agent.api.com.atproto.server.getSession({})
    expect(res.data.did).toBe(did)
    expect(res.data.handle).toBe(handle)
    expect(res.data.email).toBe(email)
  })

  it('can reset account password', async ({ network, agent, sendMailMock }) => {
    const ctx = network.pds.ctx
    using sendResetPasswordMock = vi.spyOn(ctx.mailer, 'sendResetPassword')
    await agent.api.com.atproto.server.requestPasswordReset({ email })

    expect(sendResetPasswordMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)

    const [params] = sendResetPasswordMock.mock.lastCall!
    expect(params).toEqual({
      handle: 'alice.test',
      token: expect.any(String),
    })

    const [mail] = sendMailMock.mock.lastCall!
    expect(mail.to).toEqual(email)
    expect(mail.subject).toBe(
      `Your Development PDS password reset code is ${params.token}`,
    )
    expect(mail.html).toContain('Reset password')
    expect(mail.html).toContain('alice.test')

    await agent.api.com.atproto.server.resetPassword({
      token: params.token,
      password: passwordAlt,
    })

    // Logs in with new password and not previous password
    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password,
      }),
    ).rejects.toThrow('Invalid identifier or password')

    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password: passwordAlt,
      }),
    ).resolves.toBeDefined()
  })

  it('allows only single-use of password reset token', async ({
    network,
    agent,
  }) => {
    const ctx = network.pds.ctx
    using sendResetPasswordMock = vi.spyOn(ctx.mailer, 'sendResetPassword')

    await agent.api.com.atproto.server.requestPasswordReset({ email })
    expect(sendResetPasswordMock).toHaveBeenCalledTimes(1)
    const [params] = sendResetPasswordMock.mock.lastCall!
    expect(params.token).toBeDefined()

    // Reset back from passwordAlt to password
    await agent.api.com.atproto.server.resetPassword({
      token: params.token,
      password,
    })

    // Reuse of token fails
    await expect(
      agent.api.com.atproto.server.resetPassword({
        token: params.token,
        password,
      }),
    ).rejects.toThrow(ComAtprotoServerResetPassword.InvalidTokenError)

    // Logs in with new password and not previous password
    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password: passwordAlt,
      }),
    ).rejects.toThrow('Invalid identifier or password')

    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password,
      }),
    ).resolves.toBeDefined()
  })

  it('changing password invalidates past refresh tokens', async ({
    network,
    agent,
  }) => {
    const ctx = network.pds.ctx
    using sendResetPasswordMock = vi.spyOn(ctx.mailer, 'sendResetPassword')

    await agent.api.com.atproto.server.requestPasswordReset({ email })

    expect(sendResetPasswordMock).toHaveBeenCalledTimes(1)
    const [params] = sendResetPasswordMock.mock.lastCall!
    expect(params.token).toBeDefined()

    const session = await agent.api.com.atproto.server.createSession({
      identifier: handle,
      password,
    })

    await agent.api.com.atproto.server.resetPassword({
      token: params.token.toLowerCase(), // Reset should work case-insensitively
      password,
    })

    await expect(
      agent.api.com.atproto.server.refreshSession(undefined, {
        headers: { authorization: `Bearer ${session.data.refreshJwt}` },
      }),
    ).rejects.toThrow('Token has been revoked')
  })

  it('allows only unexpired password reset tokens', async ({
    network,
    agent,
    alice,
  }) => {
    const ctx = network.pds.ctx
    const { did } = alice
    await agent.api.com.atproto.server.requestPasswordReset({ email })

    const res = await ctx.accountManager.db.db
      .updateTable('email_token')
      .where('purpose', '=', 'reset_password')
      .where('did', '=', did)
      .set({
        requestedAt: new Date(Date.now() - 16 * minsToMs).toISOString(),
      })
      .returning(['token'])
      .executeTakeFirst()
    if (!res?.token) {
      throw new Error('Missing reset token')
    }

    // Use of expired token fails
    await expect(
      agent.api.com.atproto.server.resetPassword({
        token: res.token,
        password: passwordAlt,
      }),
    ).rejects.toThrow(ComAtprotoServerResetPassword.ExpiredTokenError)

    // Still logs in with previous password
    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password: passwordAlt,
      }),
    ).rejects.toThrow('Invalid identifier or password')

    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: handle,
        password,
      }),
    ).resolves.toBeDefined()
  })

  it('allows an admin to update password', async ({
    network,
    agent,
    alice,
  }) => {
    const { did } = alice
    const tryUnauthed = agent.api.com.atproto.admin.updateAccountPassword({
      did,
      password: 'new-admin-pass',
    })
    await expect(tryUnauthed).rejects.toThrow('Authentication Required')

    await agent.api.com.atproto.admin.updateAccountPassword(
      { did, password: 'new-admin-password' },
      {
        headers: network.pds.adminAuthHeaders(),
        encoding: 'application/json',
      },
    )

    // old password fails
    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: did,
        password,
      }),
    ).rejects.toThrow('Invalid identifier or password')

    await expect(
      agent.api.com.atproto.server.createSession({
        identifier: did,
        password: 'new-admin-password',
      }),
    ).resolves.toBeDefined()
  })
})
