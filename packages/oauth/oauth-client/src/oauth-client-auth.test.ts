import { assert, describe, expect, it, test } from 'vitest'
import { JwkNotFoundError, Keyset, decodeJwtUnverified } from '@atproto/jwk'
import {
  CLIENT_ASSERTION_TYPE_JWT_BEARER,
  type OAuthAuthorizationServerMetadata,
} from '@atproto/oauth-types'
import { StubKey, ecJwk, rsaJwk } from './_stub-key.test.js'
import { AuthMethodUnsatisfiableError } from './errors/auth-method-unsatisfiable-error.js'
import {
  createClientCredentialsFactory,
  negotiateClientAuthMethod,
} from './oauth-client-auth.js'
import type { Runtime } from './runtime.js'
import { validateClientMetadata } from './validate-client-metadata.js'

const CLIENT_ID = 'https://client.example.com/client-metadata.json'
const ISSUER = 'https://as.example.com'

// Alg-less keys, as jose 5 exported them
const es256 = new StubKey(ecJwk('P-256', { kid: 'es256' }))
const es256k = new StubKey(ecJwk('secp256k1', { kid: 'es256k' }))
const rsa = new StubKey(rsaJwk({ kid: 'rsa' }))
const rsaNoKid = new StubKey(rsaJwk())

function clientMetadata(alg: string, keyset: Keyset) {
  return validateClientMetadata(
    {
      client_id: CLIENT_ID,
      redirect_uris: ['https://client.example.com/callback'],
      scope: 'atproto',
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: alg,
    },
    keyset,
  )
}

function serverMetadata(algs?: string[]) {
  return {
    issuer: ISSUER,
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: algs,
  } as Partial<OAuthAuthorizationServerMetadata> as OAuthAuthorizationServerMetadata
}

const runtime = {
  generateNonce: async () => 'nonce',
} as unknown as Runtime

describe(negotiateClientAuthMethod, () => {
  test.each([
    {
      // Not the first key with a kid, as before (§8 #12 c)
      note: 'the first key with a kid supporting the declared alg',
      keys: [es256k, es256],
      alg: 'ES256',
      server: ['ES256K', 'ES256'],
      kid: 'es256',
    },
    {
      note: 'a key of the declared alg, other keys supporting the server list',
      keys: [es256, rsa],
      alg: 'RS256',
      server: ['ES256', 'RS256'],
      kid: 'rsa',
    },
    {
      note: 'the declared ES256, when the server lists no algorithm',
      keys: [es256k, es256],
      alg: 'ES256',
      server: undefined,
      kid: 'es256',
    },
  ])('picks $note', ({ keys, alg, server, kid }) => {
    const keyset = new Keyset(keys)
    expect(
      negotiateClientAuthMethod(
        serverMetadata(server),
        clientMetadata(alg, keyset),
        keyset,
      ),
    ).toEqual({ method: 'private_key_jwt', kid })
  })

  it('fails when the server does not support the declared alg', () => {
    const keyset = new Keyset([es256, rsa])
    expect(() =>
      negotiateClientAuthMethod(
        serverMetadata(['ES256']),
        clientMetadata('RS256', keyset),
        keyset,
      ),
    ).toThrow('does not support the "RS256" client authentication algorithm')
  })

  it('fails when no key with a kid supports the declared alg', () => {
    const keyset = new Keyset([es256, rsaNoKid])
    // Accepted by validateClientMetadata, then the RS256 key loses its kid
    const metadata = clientMetadata('RS256', new Keyset([es256, rsa]))
    expect(() =>
      negotiateClientAuthMethod(
        serverMetadata(['ES256', 'RS256']),
        metadata,
        keyset,
      ),
    ).toThrow('requires at least one "RS256" signing key with a "kid"')
  })
})

describe(createClientCredentialsFactory, () => {
  it('signs a client assertion with the declared alg', async () => {
    const keyset = new Keyset([es256, rsa])
    const factory = createClientCredentialsFactory(
      { method: 'private_key_jwt', kid: 'rsa' },
      serverMetadata(['ES256', 'PS256', 'RS256']),
      clientMetadata('RS256', keyset),
      runtime,
      keyset,
    )

    const { payload } = await factory()
    assert(payload && 'client_assertion' in payload)
    expect(payload.client_id).toBe(CLIENT_ID)
    expect(payload.client_assertion_type).toBe(CLIENT_ASSERTION_TYPE_JWT_BEARER)

    const jwt = decodeJwtUnverified(payload.client_assertion)
    // An alg-less RSA key: RS256 as declared, not the PS256 it prefers (§8 #12 b)
    expect(jwt.header).toEqual({
      alg: 'RS256',
      typ: 'client-authentication+jwt',
      kid: 'rsa',
    })
    expect(jwt.payload).toMatchObject({
      iss: CLIENT_ID,
      sub: CLIENT_ID,
      aud: ISSUER,
      jti: 'nonce',
    })
    const { iat, exp } = jwt.payload
    assert(typeof iat === 'number')
    expect(exp).toBe(iat + 60)
  })

  it('fails when the server no longer supports the declared alg', () => {
    const keyset = new Keyset([es256, rsa])
    expect(() =>
      createClientCredentialsFactory(
        { method: 'private_key_jwt', kid: 'rsa' },
        serverMetadata(['ES256']),
        clientMetadata('RS256', keyset),
        runtime,
        keyset,
      ),
    ).toThrow(AuthMethodUnsatisfiableError)
  })

  test.each([
    { note: 'no longer supports the declared alg', kid: 'es256k' },
    { note: 'is no longer in the keyset', kid: 'gone' },
  ])('fails when the session key $note', ({ kid }) => {
    const keyset = new Keyset([es256, es256k])
    const err = thrown(() =>
      createClientCredentialsFactory(
        { method: 'private_key_jwt', kid },
        serverMetadata(['ES256', 'ES256K']),
        clientMetadata('ES256', keyset),
        runtime,
        keyset,
      ),
    )
    assert(err instanceof AuthMethodUnsatisfiableError)
    expect(err.cause).toBeInstanceOf(JwkNotFoundError)
  })
})

function thrown(fn: () => unknown): unknown {
  try {
    fn()
  } catch (err) {
    return err
  }
  expect.unreachable('Expected a throw')
}
