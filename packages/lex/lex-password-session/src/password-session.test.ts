/* eslint-disable @typescript-eslint/no-namespace */

import { assert, describe, expect, test, vi } from 'vitest'
import { XrpcAuthenticationError, buildAgent, xrpcSafe } from '@atproto/lex-rpc'
import { l } from '@atproto/lex-schema'
import { LexRouter, LexServerAuthError } from '@atproto/lex-server'
import { serve } from '@atproto/lex-server/nodejs'
import { AuthVerifier } from './_auth-verifier.test.js'
import { LexAuthFactorError } from './error.js'
import { com } from './lexicons/index.js'
import {
  PasswordSession,
  type PasswordSessionOptions,
  type SessionData,
} from './password-session.js'

const defaultOptions: Partial<PasswordSessionOptions> = {
  onUpdateFailure: async (session, cause) => {
    throw new Error('Should not fail to refresh session', { cause })
  },
  onDeleteFailure: async (session, cause) => {
    throw new Error('Should not fail to delete session', { cause })
  },
}

// Example app lexicon
namespace app {
  export namespace example {
    export namespace customMethod {
      export const main = l.procedure(
        'app.example.customMethod',
        l.params(),
        l.jsonPayload({ message: l.string() }),
        l.jsonPayload({
          message: l.string(),
          did: l.string({ format: 'did' }),
        }),
      )
    }

    export namespace expiredToken {
      export const main = l.query(
        'app.example.expiredToken',
        l.params(),
        l.payload(),
      )
    }
  }
}

const it = test
  // Shared by both servers: the PDS accepts the sessions the entryway creates
  .extend('authVerifier', { scope: 'file' }, () => new AuthVerifier())
  .extend(
    'pdsOrigin',
    { scope: 'file' },
    async ({ authVerifier }, { onCleanup }) => {
      const pdsRouter = new LexRouter()
        .add(app.example.customMethod, {
          auth: authVerifier.accessStrategy,
          handler: async ({ input, credentials: { session } }) => {
            return { body: { message: input.body.message, did: session.did } }
          },
        })
        .add(app.example.expiredToken, async () => {
          throw new LexServerAuthError('ExpiredToken', 'Token expired')
        })

      const pdsServer = await serve(pdsRouter)
      onCleanup(() => pdsServer[Symbol.asyncDispose]())
      const { port } = pdsServer.address() as { port: number }
      return `http://localhost:${port}`
    },
  )
  .extend(
    'entrywayOrigin',
    { scope: 'file' },
    async ({ authVerifier, pdsOrigin }, { onCleanup }) => {
      const entrywayRouter = new LexRouter()
        .add(com.atproto.server.createSession, async ({ input }) => {
          const session = await authVerifier.create(input.body)

          const body: com.atproto.server.createSession.$OutputBody = {
            accessJwt: session.accessJwt,
            refreshJwt: session.refreshJwt,

            did: session.did,
            didDoc: {
              '@context': 'https://w3.org/ns/did/v1',
              id: session.did,
              service: [
                {
                  id: `${session.did}#atproto_pds`,
                  type: 'AtprotoPersonalDataServer',
                  serviceEndpoint: pdsOrigin,
                },
              ],
            },
            handle: session.handle,
          }

          return { body }
        })
        .add(com.atproto.server.getSession, {
          auth: authVerifier.accessStrategy,
          handler: async ({ credentials: { session } }) => {
            const body: com.atproto.server.getSession.$OutputBody = {
              did: session.did,
              didDoc: {
                '@context': 'https://w3.org/ns/did/v1',
                id: session.did,
                service: [
                  {
                    id: `${session.did}#atproto_pds`,
                    type: 'AtprotoPersonalDataServer',
                    serviceEndpoint: pdsOrigin,
                  },
                ],
              },
              handle: session.handle,
              email: session.email,
              emailConfirmed: true,
              emailAuthFactor: false,
              active: true,
              status: 'active',
            }

            return { body }
          },
        })
        .add(com.atproto.server.refreshSession, {
          auth: authVerifier.refreshStrategy,
          handler: async ({ credentials: { session } }) => {
            await session.rotate()

            // Note, we omit email and didDoc here to test that they are properly
            // fetched via getSession in the agent
            const body: com.atproto.server.refreshSession.$OutputBody = {
              accessJwt: session.accessJwt,
              refreshJwt: session.refreshJwt,

              did: session.did,
              didDoc: undefined,
              handle: session.handle,

              email: undefined,
              emailConfirmed: undefined,
            }

            return { body }
          },
        })
        .add(com.atproto.server.deleteSession, {
          auth: authVerifier.refreshStrategy,
          handler: async ({ credentials: { session } }) => {
            await session.destroy()
            return {}
          },
        })

      const entrywayServer = await serve(entrywayRouter)
      onCleanup(() => entrywayServer[Symbol.asyncDispose]())
      const { port } = entrywayServer.address() as { port: number }
      return `http://localhost:${port}`
    },
  )

describe(PasswordSession, () => {
  it('fails with invalid credentials', async ({ entrywayOrigin }) => {
    const onDeleted: PasswordSessionOptions['onDeleted'] = vi.fn()
    const onUpdated: PasswordSessionOptions['onUpdated'] = vi.fn()

    await expect(
      PasswordSession.login({
        ...defaultOptions,
        service: entrywayOrigin,
        identifier: 'alice',
        password: 'wrong-password',
        onDeleted,
        onUpdated,
      }),
    ).rejects.toMatchObject({
      success: false,
      error: 'AuthenticationRequired',
    })

    expect(onDeleted).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('requires 2fa', async ({ entrywayOrigin }) => {
    const onDeleted: PasswordSessionOptions['onDeleted'] = vi.fn()
    const onUpdated: PasswordSessionOptions['onUpdated'] = vi.fn()

    const result = await PasswordSession.login({
      ...defaultOptions,
      service: entrywayOrigin,
      identifier: 'alice',
      password: 'password123',
      onDeleted,
      onUpdated,
    }).then(
      () => {
        throw new Error('Expected to fail')
      },
      (err: unknown) => err,
    )

    assert(result instanceof LexAuthFactorError)
    expect(result.error).toBe('AuthFactorTokenRequired')
    expect(onDeleted).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('logs in', async ({ entrywayOrigin }) => {
    const onDeleted: PasswordSessionOptions['onDeleted'] = vi.fn()
    const onUpdated: PasswordSessionOptions['onUpdated'] = vi.fn()

    const session = await PasswordSession.login({
      ...defaultOptions,
      service: entrywayOrigin,
      identifier: 'alice',
      password: 'password123',
      authFactorToken: '2fa-token',
      onDeleted,
      onUpdated,
    })

    expect(onUpdated).toHaveBeenCalledTimes(1)

    const response = await xrpcSafe(session, app.example.customMethod, {
      body: { message: 'hello' },
    })

    assert(response.success)
    expect(response.body).toMatchObject({
      message: 'hello',
      did: 'did:example:alice',
    })

    const secondResponse = await xrpcSafe(session, app.example.customMethod, {
      body: { message: 'world' },
    })

    assert(secondResponse.success)
    expect(secondResponse.body).toMatchObject({
      message: 'world',
      did: 'did:example:alice',
    })

    expect(onDeleted).not.toHaveBeenCalled()

    await session.logout()

    expect(onDeleted).toHaveBeenCalled()

    const deletedResponse = await xrpcSafe(session, app.example.customMethod, {
      body: { message: 'hello' },
    })

    assert(!deletedResponse.success)
    expect(deletedResponse.message).toBe('Unable to fulfill XRPC request')
    expect(deletedResponse.cause).toMatchObject({
      message: 'Logged out',
    })
  })

  it('fails to perform unauthenticated call', async ({ pdsOrigin }) => {
    const agent = buildAgent(pdsOrigin)
    const result = await xrpcSafe(agent, app.example.customMethod, {
      body: { message: 'hello' },
    })

    assert(result.success === false)
    assert(result instanceof XrpcAuthenticationError)
    expect(result).toMatchObject({
      success: false,
      error: 'AuthenticationRequired',
    })
    expect(result.wwwAuthenticate).toEqual({
      Bearer: { realm: 'access token' },
    })
  })

  it('refreshes expired token', async ({ entrywayOrigin }) => {
    const onDeleted: PasswordSessionOptions['onDeleted'] = vi.fn()
    const onUpdated: PasswordSessionOptions['onUpdated'] = vi.fn()

    const session = await PasswordSession.login({
      ...defaultOptions,
      service: entrywayOrigin,
      identifier: 'bob',
      password: 'password123',
      authFactorToken: '2fa-token',
      onUpdated,
      onDeleted,
    })

    const response = await xrpcSafe(session, app.example.customMethod, {
      body: { message: 'before' },
    })

    assert(response.success)
    expect(response.body).toMatchObject({
      message: 'before',
      did: 'did:example:bob',
    })

    expect(onUpdated).toHaveBeenCalledTimes(1)

    const expiredResponse = await xrpcSafe(session, app.example.expiredToken)
    assert(!expiredResponse.success)
    expect(expiredResponse.error).toBe('ExpiredToken')

    expect(onUpdated).toHaveBeenCalledTimes(2)
    expect(onUpdated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: entrywayOrigin,

        accessJwt: expect.any(String),
        refreshJwt: expect.any(String),

        email: expect.stringContaining('@'),
        emailConfirmed: true,
        emailAuthFactor: false,
        handle: 'bob.example',
        did: 'did:example:bob',
        didDoc: expect.objectContaining({ id: 'did:example:bob' }),
      }),
    )

    const refreshedResponse = await xrpcSafe(
      session,
      app.example.customMethod,
      { body: { message: 'after' } },
    )

    assert(refreshedResponse.success)
    expect(refreshedResponse.body).toMatchObject({
      message: 'after',
      did: 'did:example:bob',
    })
  })

  it('restores session from storage', async ({ entrywayOrigin }) => {
    const onDeleted: PasswordSessionOptions['onDeleted'] = vi.fn()
    const onUpdated: PasswordSessionOptions['onUpdated'] = vi.fn()

    const initialAgent = await PasswordSession.login({
      ...defaultOptions,
      service: entrywayOrigin,
      identifier: 'carla',
      password: 'password123',
      authFactorToken: '2fa-token',
      onUpdated,
      onDeleted,
    })

    expect(initialAgent.did).toEqual('did:example:carla')
    expect(onDeleted).toHaveBeenCalledTimes(0)
    expect(onUpdated).toHaveBeenCalledTimes(1)
    expect(onUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        accessJwt: expect.any(String),
        refreshJwt: expect.any(String),
      }),
    )

    const sessionData = initialAgent.session

    const resumedAgent = await PasswordSession.resume(sessionData, {
      ...defaultOptions,
      onUpdated,
      onDeleted,
    })

    expect(resumedAgent.did).toEqual('did:example:carla')
    expect(onDeleted).toHaveBeenCalledTimes(0)
    expect(onUpdated).toHaveBeenCalledTimes(2)

    // The initial session was refreshed. The data it contains is now invalid.
    await expect(initialAgent.refresh()).rejects.toMatchObject({
      success: false,
      error: 'ExpiredToken',
    })

    expect(onDeleted).toHaveBeenCalledTimes(1)

    const agent = buildAgent(resumedAgent)
    const response = await xrpcSafe(agent, app.example.customMethod, {
      body: { message: 'resume' },
    })

    assert(response.success)
    expect(response.body).toMatchObject({
      message: 'resume',
      did: 'did:example:carla',
    })

    expect(onDeleted).toHaveBeenCalledTimes(1)
    expect(onUpdated).toHaveBeenCalledTimes(2)

    await resumedAgent.logout()

    expect(onDeleted).toHaveBeenCalledTimes(2)
    expect(onUpdated).toHaveBeenCalledTimes(2)
  })

  it('silently ignores expected logout errors', async ({ entrywayOrigin }) => {
    let sessionData: SessionData | null = null

    const session = await PasswordSession.login({
      ...defaultOptions,
      service: entrywayOrigin,
      identifier: 'dave',
      password: 'password123',
      authFactorToken: '2fa-token',
      onUpdated: (data) => {
        sessionData = structuredClone(data)
      },
    })

    assert(sessionData)

    await session.logout()
    await session.logout()

    await PasswordSession.delete(sessionData)
    await PasswordSession.delete(sessionData)
  })
})
