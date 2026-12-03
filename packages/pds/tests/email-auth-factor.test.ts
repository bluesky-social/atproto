import { describe, expect, vi } from 'vitest'
import { ComAtprotoServerUpdateEmail } from '@atproto/api'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'

// Toggling the factor requires a *confirmed* address, so this suite owns an
// account it can confirm in its seed and then mutate freely.
const it = seedTest(async (sc) => {
  const { network } = sc
  const ctx = network.pds.ctx
  const agent = network.pds.getAgent()
  using sendConfirmEmailMock = vi.spyOn(ctx.mailer, 'sendConfirmEmail')

  const faye = await sc.createAccount('faye', {
    handle: 'faye.test',
    email: 'faye@test.com',
    password: 'faye-pass',
  })

  // The pure-toggle branch in `updateEmail` only engages for a *confirmed*
  // address, and accounts start out unconfirmed.
  await agent.api.com.atproto.server.requestEmailConfirmation(undefined, {
    headers: sc.getHeaders(faye.did),
  })
  const [params] = sendConfirmEmailMock.mock.lastCall!

  await agent.api.com.atproto.server.confirmEmail(
    { email: faye.email, token: params.token },
    { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
  )
}, noAppViewTest)
  .extend(
    'sendMailMock',
    { scope: 'file', auto: true },
    ({ sc }, { onCleanup }) => {
      const sendMailMock = vi
        .spyOn(sc.network.pds.ctx.mailer.transporter, 'sendMail')
        .mockImplementation(async () => {})
      onCleanup(() => sendMailMock.mockRestore())
      return sendMailMock
    },
  )
  // Captured token for disabling the email auth factor:
  .extend('tokens', { scope: 'file' }, () => ({}) as { disableToken: string })

describe('email auth factor', () => {
  it.beforeEach(async ({ sendMailMock }) => {
    // Catch-all: never actually send, but keep recording calls for assertions.
    sendMailMock.mockClear()
  })

  it('enables the auth factor without a token', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: true },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
    // Enabling only adds protection, so no OTP is dispatched.
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it('no-ops when the auth factor is already enabled', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: true },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it('does not request a factor change when emailAuthFactor is omitted', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    const attempt = agent.api.com.atproto.server.updateEmail(
      { email: faye.email },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerUpdateEmail.TokenRequiredError,
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it('rejects enabling the auth factor while changing email even if already enabled', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    const attempt = agent.api.com.atproto.server.updateEmail(
      { email: 'new-faye@test.com', emailAuthFactor: true },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      'Please change and verify your email before enabling OTP',
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it('requires a confirmation token to disable the auth factor', async ({
    network,
    sc,
    tokens,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    using sendUpdateEmailMock = vi.spyOn(ctx.mailer, 'sendUpdateEmail')

    const attempt = agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: false },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerUpdateEmail.TokenRequiredError,
    )

    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(1)
    const [params] = sendUpdateEmailMock.mock.lastCall!
    tokens.disableToken = params.token
    expect(tokens.disableToken).toBeDefined()

    // The first, token-less call must not have changed anything.
    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
  })

  it('rejects the email auth factor change with an invalid token', async ({
    network,
    sc,
    tokens,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    const { disableToken } = tokens
    // Should never equal exactly this string, since the token is randomly
    // generated, but verify just in case:
    expect(disableToken).not.toEqual('AAAAA-AAAAA')

    const attempt = agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: false, token: 'AAAAA-AAAAA' },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerUpdateEmail.InvalidTokenError,
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )

    // An invalid token should have no side-effects:
    expect(session.data.emailAuthFactor).toBe(true)
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
  })

  it('disables the auth factor with a valid token', async ({
    network,
    sc,
    tokens,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    const { disableToken } = tokens
    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: false, token: disableToken },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(false)
    // A pure toggle must not disturb the address or its confirmed status.
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
  })

  // The social-app asks for the code with `requestEmailUpdate` rather than
  // making the token-less `updateEmail` call, so a token minted there must be
  // accepted here. That is the reason both sides share the `update_email` token
  // type instead of the disable flow having one of its own.
  it('disables the auth factor with a requestEmailUpdate token', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: true },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    using sendUpdateEmailMock = vi.spyOn(ctx.mailer, 'sendUpdateEmail')

    const res = await agent.api.com.atproto.server.requestEmailUpdate(
      undefined,
      { headers: sc.getHeaders(faye.did) },
    )
    expect(res.data.tokenRequired).toBe(true)
    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(1)
    const [params] = sendUpdateEmailMock.mock.lastCall!

    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: false, token: params.token },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(false)
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
  })

  it('no-ops when the auth factor is already disabled', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    using sendUpdateEmailMock = vi.spyOn(ctx.mailer, 'sendUpdateEmail')

    await agent.api.com.atproto.server.updateEmail(
      { email: faye.email, emailAuthFactor: false },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    // There is no second factor left to remove, so the call is idempotent:
    // nothing to confirm, and no OTP dispatched.
    expect(sendUpdateEmailMock).not.toHaveBeenCalled()
    expect(sendMailMock).not.toHaveBeenCalled()

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(false)
    expect(session.data.emailConfirmed).toBe(true)
  })

  // Addresses are stored lowercased, so a mixed-case address from the client
  // has to be normalized before it is compared. Skipping that normalization
  // does not fail loudly: the request misses the pure-toggle branch and falls
  // through to a real email change, which clears `emailConfirmedAt` and drops
  // the factor row.
  it('matches the account email case-insensitively', async ({
    network,
    sc,
    sendMailMock,
  }) => {
    const agent = network.pds.getAgent()
    const faye = sc.accounts[sc.dids.faye]
    const mixedCase = 'FaYe@TeSt.com'
    expect(mixedCase.toLowerCase()).toBe(faye.email)
    expect(mixedCase).not.toBe(faye.email)

    await agent.api.com.atproto.server.updateEmail(
      { email: mixedCase, emailAuthFactor: true },
      { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(faye.did) },
    )
    expect(session.data.emailAuthFactor).toBe(true)
    // The stored address keeps its original casing and stays confirmed: this
    // was a toggle, not an email change.
    expect(session.data.email).toBe(faye.email)
    expect(session.data.emailConfirmed).toBe(true)
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  // The OAuth sign-in path lets a device that was remembered within the last 30
  // days skip the email OTP: `OAuthStore.authenticateAccount` turns that cutoff
  // into an `allowOtpBypassFor` DID list that it hands to `login`. These two
  // tests pin the security-sensitive contract that list controls — a device
  // whose DID is absent (e.g. never trusted, or trusted >30 days ago) still
  // owes an OTP, while a trusted DID skips it.
  describe('OTP bypass for trusted devices', () => {
    it.beforeEach(async ({ network, sc, sendMailMock }) => {
      const agent = network.pds.getAgent()
      const faye = sc.accounts[sc.dids.faye]
      // Re-enable the factor so these tests are independent of ordering.
      await agent.api.com.atproto.server.updateEmail(
        { email: faye.email, emailAuthFactor: true },
        { headers: sc.getHeaders(faye.did), encoding: 'application/json' },
      )
      sendMailMock.mockClear()
    })

    it('requires an email OTP when the DID is not eligible for bypass', async ({
      network,
      sc,
      sendMailMock,
    }) => {
      const ctx = network.pds.ctx
      const faye = sc.accounts[sc.dids.faye]
      const attempt = ctx.accountManager.login({
        identifier: faye.did,
        password: 'faye-pass',
        allowOtpBypassFor: [],
      })

      await expect(attempt).rejects.toThrow(
        'A sign in code has been sent to your email address',
      )
      // A challenge email is dispatched precisely because OTP is required.
      expect(sendMailMock).toHaveBeenCalledTimes(1)
    })

    it('skips the email OTP when the DID is eligible for bypass', async ({
      network,
      sc,
      sendMailMock,
    }) => {
      const ctx = network.pds.ctx
      const faye = sc.accounts[sc.dids.faye]
      const { user, appPassword } = await ctx.accountManager.login({
        identifier: faye.did,
        password: 'faye-pass',
        allowOtpBypassFor: [faye.did],
      })

      expect(user.did).toBe(faye.did)
      expect(appPassword).toBeNull()
      // No OTP is minted or sent for a trusted device.
      expect(sendMailMock).not.toHaveBeenCalled()
    })

    // `createSession` forwards only the inputs its lexicon declares to
    // `login()`. Lexicon objects are open, so an undeclared property still
    // reaches the handler; it should not be treated as a `login()` option.
    it('ignores an allowOtpBypassFor supplied in the request body', async ({
      network,
      sc,
      sendMailMock,
    }) => {
      const faye = sc.accounts[sc.dids.faye]
      const res = await fetch(
        `${network.pds.url}/xrpc/com.atproto.server.createSession`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            identifier: faye.did,
            password: 'faye-pass',
            allowOtpBypassFor: [faye.did],
          }),
        },
      )

      expect(res.status).toBe(401)
      await expect(res.json()).resolves.toMatchObject({
        error: 'AuthFactorTokenRequired',
      })
      // The request fell through to the challenge mail, not to a session.
      expect(sendMailMock).toHaveBeenCalledTimes(1)
    })
  })
})
