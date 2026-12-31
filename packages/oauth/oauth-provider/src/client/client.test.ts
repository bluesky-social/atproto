import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { describe, expect, it } from 'vitest'
import { CLIENT_ASSERTION_TYPE_JWT_BEARER } from '@atproto/oauth-types'
import { InvalidClientError } from '../errors/invalid-client-error.js'
import { Client } from './client.js'

const audience = 'https://pds.example.com'

async function setupClient() {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const jwk = await exportJWK(publicKey)
  jwk.alg = 'ES256'
  jwk.use = 'sig'
  jwk.kid = 'test-key'

  const clientId = 'https://example.com/oauth-client.json'
  const jwks = { keys: [jwk] }
  const client = new Client(
    clientId,
    {
      redirect_uris: ['https://example.com/callback'],
      token_endpoint_auth_method: 'private_key_jwt',
      jwks,
    },
    jwks,
    { isFirstParty: false, isTrusted: false },
  )

  return { client, clientId, privateKey }
}

async function signClientAssertion(
  privateKey: CryptoKey,
  clientId: string,
  iat: number,
) {
  const exp = iat + 60
  return new SignJWT({ jti: 'test-jti' })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(audience)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(privateKey)
}

describe('Client.authenticate (private_key_jwt)', () => {
  it('accepts a client_assertion whose iat is slightly in the future', async () => {
    const { client, clientId, privateKey } = await setupClient()
    const iat = Math.floor(Date.now() / 1000) + 1
    const client_assertion = await signClientAssertion(
      privateKey,
      clientId,
      iat,
    )

    await expect(
      client.authenticate(
        {
          client_id: clientId,
          client_assertion_type: CLIENT_ASSERTION_TYPE_JWT_BEARER,
          client_assertion,
        },
        { authorizationServerIdentifier: audience },
      ),
    ).resolves.toMatchObject({ method: 'private_key_jwt', jti: 'test-jti' })
  })

  it('rejects a client_assertion whose iat is far in the future', async () => {
    const { client, clientId, privateKey } = await setupClient()
    const iat = Math.floor(Date.now() / 1000) + 120
    const client_assertion = await signClientAssertion(
      privateKey,
      clientId,
      iat,
    )

    await expect(
      client.authenticate(
        {
          client_id: clientId,
          client_assertion_type: CLIENT_ASSERTION_TYPE_JWT_BEARER,
          client_assertion,
        },
        { authorizationServerIdentifier: audience },
      ),
    ).rejects.toBeInstanceOf(InvalidClientError)
  })

  it('rejects a client_assertion whose iat is unreasonably far in the past', async () => {
    const { client, clientId, privateKey } = await setupClient()
    const iat = Math.floor(Date.now() / 1000) - 120
    const client_assertion = await signClientAssertion(
      privateKey,
      clientId,
      iat,
    )

    await expect(
      client.authenticate(
        {
          client_id: clientId,
          client_assertion_type: CLIENT_ASSERTION_TYPE_JWT_BEARER,
          client_assertion,
        },
        { authorizationServerIdentifier: audience },
      ),
    ).rejects.toBeInstanceOf(InvalidClientError)
  })
})
