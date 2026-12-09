import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { JwkError, Keyset } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import {
  API_ENDPOINT_PREFIX,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
} from '@atproto/oauth-provider-api'
import { ISSUER, setupProvider } from '../_provider.test.js'
import type { DeviceId } from '../device/device-id.js'
import { asHandler } from '../lib/http/middleware.js'
import type { OAuthProvider } from '../oauth-provider.js'
import { createApiMiddleware } from './create-api-middleware.js'

const CSRF = 'c'.repeat(24)
const DID = 'did:plc:2ihkmqhirw5tturitpdyf2fa'

/**
 * Serves the account API of `provider`, for as long as the returned object is
 * not disposed.
 */
async function startApi(provider: OAuthProvider) {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(
    createServer(asHandler(createApiMiddleware(provider, {}))),
  )
  await once(server.listen(0, '127.0.0.1'), 'listening')

  // node:http rather than fetch(): Sec-Fetch-* are forbidden header names.
  const post = (endpoint: string, body: unknown, bearer: string) =>
    new Promise<{ status: number; json: Record<string, unknown> }>(
      (resolve, reject) => {
        const payload = JSON.stringify(body)
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: (server.address() as AddressInfo).port,
            method: 'POST',
            path: `${API_ENDPOINT_PREFIX}${endpoint}`,
            headers: {
              authorization: `Bearer ${bearer}`,
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              cookie: `${CSRF_COOKIE_NAME}=${CSRF}`,
              [CSRF_HEADER_NAME]: CSRF,
              'sec-fetch-mode': 'same-origin',
              'sec-fetch-site': 'same-origin',
              origin: ISSUER,
              referer: `${ISSUER}/account`,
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
      },
    )

  const resources = stack.move()
  return {
    post,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

describe(createApiMiddleware, () => {
  describe('ephemeral bearer tokens', () => {
    async function setupApi() {
      const key = await generateKey(['ES256'], { kid: 'k1' })
      const { provider } = await setupProvider({ keyset: new Keyset([key]) })
      const ephemeralToken = await provider.signer.createEphemeralToken({
        sub: DID,
        deviceId: `dev-${'a'.repeat(32)}` as DeviceId,
      })
      return { key, provider, ephemeralToken }
    }

    it('answers 401 to an invalid token', async () => {
      const { provider, ephemeralToken } = await setupApi()
      await using api = await startApi(provider)

      await expect(
        api.post(
          '/update-email-request',
          { did: DID },
          `${ephemeralToken.slice(0, -4)}AAAA`,
        ),
      ).resolves.toMatchObject({
        status: 401,
        json: { error: 'unauthorized' },
      })
    })

    it('answers 500 when its own keyset fails', async () => {
      const { key, provider, ephemeralToken } = await setupApi()
      await using api = await startApi(provider)
      using _ = vi
        .spyOn(key, 'verifyJws')
        .mockRejectedValue(new JwkError('Unable to verify'))

      await expect(
        api.post('/update-email-request', { did: DID }, ephemeralToken),
      ).resolves.toEqual({
        status: 500,
        json: { error: 'server_error', error_description: 'Server error' },
      })
    })
  })
})
