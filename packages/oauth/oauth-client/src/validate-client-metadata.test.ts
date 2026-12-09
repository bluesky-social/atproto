import { describe, expect, it, test } from 'vitest'
import { Keyset } from '@atproto/jwk'
import { StubKey, ecJwk, rsaJwk } from './_stub-key.test.js'
import { validateClientMetadata } from './validate-client-metadata.js'

const NOW = Math.floor(Date.now() / 1000)

function validate(alg: string, keys: StubKey[]) {
  const keyset = new Keyset(keys)
  return validateClientMetadata(
    {
      client_id: 'https://client.example.com/client-metadata.json',
      redirect_uris: ['https://client.example.com/callback'],
      scope: 'atproto',
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: alg,
    },
    keyset,
  )
}

const es256 = new StubKey(ecJwk('P-256', { kid: 'es256' }))

describe(validateClientMetadata, () => {
  test.each([
    { note: 'ES256 with an ES256 key', alg: 'ES256', keys: [es256] },
    {
      note: 'RS256 with an alg-less RSA key',
      alg: 'RS256',
      keys: [es256, new StubKey(rsaJwk({ kid: 'rsa' }))],
    },
  ])('accepts $note', ({ alg, keys }) => {
    expect(validate(alg, keys).token_endpoint_auth_signing_alg).toBe(alg)
  })

  // §8 #12 (a) and (c): the client used to sign with another algorithm
  test.each([
    { note: 'RS256 with EC keys only', alg: 'RS256', keys: [es256] },
    {
      note: 'ES256K with no ES256K key',
      alg: 'ES256K',
      keys: [es256, new StubKey(rsaJwk({ kid: 'rsa' }))],
    },
    {
      note: 'RS256 with an RSA key bound to PS256',
      alg: 'RS256',
      keys: [es256, new StubKey(rsaJwk({ kid: 'rsa', alg: 'PS256' }))],
    },
    {
      note: 'RS256 with an RSA key without kid',
      alg: 'RS256',
      keys: [es256, new StubKey(rsaJwk())],
    },
    {
      note: 'ES256K with a revoked ES256K key',
      alg: 'ES256K',
      keys: [
        es256,
        new StubKey(
          ecJwk('secp256k1', { kid: 'k', revoked: { revoked_at: NOW - 1 } }),
        ),
      ],
    },
    {
      note: 'ES256K with an expired ES256K key',
      alg: 'ES256K',
      keys: [
        es256,
        new StubKey(ecJwk('secp256k1', { kid: 'k', exp: NOW - 60 })),
      ],
    },
    { note: 'an unknown algorithm', alg: 'foo', keys: [es256] },
  ])('rejects $note', ({ alg, keys }) => {
    expect(() => validate(alg, keys)).toThrow(
      `"token_endpoint_auth_signing_alg" is "${alg}", but no active signing key with a "kid" property supports it`,
    )
  })

  it('still requires an ES256 key', () => {
    expect(() =>
      validate('RS256', [new StubKey(rsaJwk({ kid: 'rsa' }))]),
    ).toThrow('requires at least one active "ES256" signing key')
  })
})
