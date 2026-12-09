import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { JwkError, Keyset } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import { CLIENT_ID, setupProvider } from '../_provider.test.js'
import { asHandler } from '../lib/http/middleware.js'
import type { OAuthProvider } from '../oauth-provider.js'
import type { TokenId } from '../token/token-id.js'
import { createOAuthMiddleware } from './create-oauth-middleware.js'

/**
 * Serves the OAuth endpoints of `provider`, for as long as the returned object
 * is not disposed.
 */
async function startOAuthEndpoints(provider: OAuthProvider) {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(
    createServer(asHandler(createOAuthMiddleware(provider, {}))),
  )
  await once(server.listen(0, '127.0.0.1'), 'listening')

  const post = (path: string, body: unknown) =>
    new Promise<{ status: number; json: unknown }>((resolve, reject) => {
      const payload = JSON.stringify(body)
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          method: 'POST',
          path,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          },
        },
        (res) => {
          let text = ''
          res.on('data', (chunk) => (text += chunk))
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }),
          )
        },
      )
      req.on('error', reject)
      req.end(payload)
    })

  const resources = stack.move()
  return {
    post,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

describe(createOAuthMiddleware, () => {
  describe('/oauth/revoke', () => {
    async function setupRevoke() {
      const key = await generateKey(['ES256'], { kid: 'k1' })
      const { provider } = await setupProvider({
        keyset: new Keyset([key]),
        client: { metadata: { dpop_bound_access_tokens: false } },
      })
      const now = Math.floor(Date.now() / 1e3)
      const accessToken = await provider.signer.createAccessToken({
        sub: 'did:plc:2ihkmqhirw5tturitpdyf2fa',
        jti: `tok-${'0'.repeat(32)}` as TokenId,
        iat: now,
        exp: now + 60,
      })
      return { key, provider, accessToken }
    }

    it('answers 200 to a token it does not know (RFC 7009 §2.2)', async () => {
      const { provider, accessToken } = await setupRevoke()
      await using endpoints = await startOAuthEndpoints(provider)

      await expect(
        endpoints.post('/oauth/revoke', {
          client_id: CLIENT_ID,
          token: `${accessToken.slice(0, -4)}AAAA`,
        }),
      ).resolves.toMatchObject({ status: 200 })
      await expect(
        endpoints.post('/oauth/revoke', {
          client_id: CLIENT_ID,
          token: accessToken,
        }),
      ).resolves.toMatchObject({ status: 200 })
    })

    it('answers 500 when its own keyset fails, as nothing was revoked', async () => {
      const { key, provider, accessToken } = await setupRevoke()
      await using endpoints = await startOAuthEndpoints(provider)
      using _ = vi
        .spyOn(key, 'verifyJws')
        .mockRejectedValue(new JwkError('Unable to verify'))

      await expect(
        endpoints.post('/oauth/revoke', {
          client_id: CLIENT_ID,
          token: accessToken,
        }),
      ).resolves.toEqual({
        status: 500,
        json: { error: 'server_error', error_description: 'Server error' },
      })
    })
  })
})
