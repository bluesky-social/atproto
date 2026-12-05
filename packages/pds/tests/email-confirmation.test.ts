import { describe, expect, vi } from 'vitest'
import {
  ComAtprotoServerConfirmEmail,
  ComAtprotoServerUpdateEmail,
} from '@atproto/api'
import { noAppViewTestWithSeed } from './_fixtures.js'
import userSeed from './seeds/users.js'

const it = noAppViewTestWithSeed(userSeed)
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
  .extend(
    'tokens',
    { scope: 'file' },
    () => ({}) as { confirmToken: string; updateToken: string },
  )

describe('email confirmation', () => {
  it.beforeEach(async ({ sendMailMock }) => {
    // Catch-all: never actually send, but keep recording calls for assertions.
    sendMailMock.mockClear()
  })

  it('starts a user out unverified', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(alice.did) },
    )
    expect(session.data.emailConfirmed).toEqual(false)
  })

  it('allows email update without token when unverified', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const res = await agent.api.com.atproto.server.requestEmailUpdate(
      undefined,
      { headers: sc.getHeaders(alice.did) },
    )
    expect(res.data.tokenRequired).toBe(false)

    await agent.api.com.atproto.server.updateEmail(
      {
        email: 'new-alice@example.com',
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(alice.did) },
    )
    expect(session.data.email).toEqual('new-alice@example.com')
    expect(session.data.emailConfirmed).toEqual(false)
    alice.email = session.data.email!
  })

  it('requests email confirmation', async ({
    network,
    sc,
    sendMailMock,
    tokens,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    using sendConfirmEmailMock = vi.spyOn(ctx.mailer, 'sendConfirmEmail')

    await agent.api.com.atproto.server.requestEmailConfirmation(undefined, {
      headers: sc.getHeaders(alice.did),
    })

    expect(sendConfirmEmailMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    const [params] = sendConfirmEmailMock.mock.lastCall!
    expect(params).toEqual({
      token: expect.any(String),
    })

    const [mail] = sendMailMock.mock.lastCall!
    expect(mail.to).toEqual(alice.email)
    expect(mail.subject).toBe(
      `Your Development PDS email confirmation code is ${params.token}`,
    )
    expect(mail.html).toContain('Confirm your email')
    tokens.confirmToken = params.token

    expect(tokens.confirmToken).toBeDefined()
  })

  it('fails email confirmation with a bad token', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const attempt = agent.api.com.atproto.server.confirmEmail(
      {
        email: alice.email,
        token: '123456',
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerConfirmEmail.InvalidTokenError,
    )
  })

  it('fails email confirmation with a bad token', async ({
    network,
    sc,
    tokens,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const { confirmToken } = tokens
    const attempt = agent.api.com.atproto.server.confirmEmail(
      {
        email: 'fake-alice@example.com',
        token: confirmToken,
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerConfirmEmail.InvalidEmailError,
    )
  })

  it('confirms email', async ({ network, sc, tokens }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const { confirmToken } = tokens
    await agent.api.com.atproto.server.confirmEmail(
      {
        email: alice.email,
        token: confirmToken,
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(alice.did) },
    )
    expect(session.data.emailConfirmed).toBe(true)
  })

  it('disallows email update without token when verified', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const attempt = agent.api.com.atproto.server.updateEmail(
      {
        email: 'new-alice-2@example.com',
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerUpdateEmail.TokenRequiredError,
    )
  })

  it('requests email update', async ({ network, sc, sendMailMock, tokens }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    using sendUpdateEmailMock = vi.spyOn(ctx.mailer, 'sendUpdateEmail')

    const res = await agent.api.com.atproto.server.requestEmailUpdate(
      undefined,
      {
        headers: sc.getHeaders(alice.did),
      },
    )
    expect(res.data.tokenRequired).toBe(true)
    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    const [params] = sendUpdateEmailMock.mock.lastCall!
    expect(params).toEqual({
      token: expect.any(String),
    })
    const [mail] = sendMailMock.mock.lastCall!
    expect(mail.to).toEqual(alice.email)
    expect(mail.subject).toBe(
      `Your Development PDS email update code is ${params.token}`,
    )
    expect(mail.html).toContain('Update your email')

    tokens.updateToken = params.token

    expect(tokens.updateToken).toBeDefined()
  })

  it('fails email update with a bad token', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const attempt = agent.api.com.atproto.server.updateEmail(
      {
        email: 'new-alice-2@example.com',
        token: '123456',
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      ComAtprotoServerUpdateEmail.InvalidTokenError,
    )
  })

  it('fails email update with a badly formatted email', async ({
    network,
    sc,
    tokens,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const { updateToken } = tokens
    const attempt = agent.api.com.atproto.server.updateEmail(
      {
        email: 'bad-email@disposeamail.com',
        token: updateToken,
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      'This email address is not supported, please use a different email.',
    )
  })

  it('fails email update with in-use email', async ({
    network,
    sc,
    tokens,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const { updateToken } = tokens
    const attempt = agent.api.com.atproto.server.updateEmail(
      {
        email: 'bob@test.com',
        token: updateToken,
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      'This email address is already in use, please use a different email.',
    )
  })

  it('updates email', async ({ network, sc, tokens }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const { updateToken } = tokens
    await agent.api.com.atproto.server.updateEmail(
      {
        email: 'new-alice-2@example.com',
        token: updateToken,
      },
      { headers: sc.getHeaders(alice.did), encoding: 'application/json' },
    )

    const session = await agent.api.com.atproto.server.getSession(
      {},
      { headers: sc.getHeaders(alice.did) },
    )
    expect(session.data.email).toBe('new-alice-2@example.com')
    expect(session.data.emailConfirmed).toBe(false)
  })
})
