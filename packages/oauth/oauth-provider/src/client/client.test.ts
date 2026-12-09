import { randomUUID } from 'node:crypto'
import { assert, describe, expect, it, onTestFinished, test, vi } from 'vitest'
import type * as JwkModule from '@atproto/jwk'
import {
  JoseInternalError,
  JwkError,
  type Jwks,
  type JwsAlgorithm,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  type JwsKey,
  JwsSignatureError,
  type JwtPayload,
  JwtVerifyError,
  Keyset,
  verifyJwtWithJwks,
} from '@atproto/jwk'
import { generateKey, importKey, jwkPlatform } from '@atproto/jwk-node'
import {
  CLIENT_ASSERTION_TYPE_JWT_BEARER,
  type OAuthClientCredentials,
  type OAuthClientMetadata,
} from '@atproto/oauth-types'
import { CLIENT_ID, ISSUER, clientMetadata } from '../_provider.test.js'
import { buildErrorStatus } from '../errors/error-parser.js'
import { InvalidClientError } from '../errors/invalid-client-error.js'
import { InvalidClientMetadataError } from '../errors/invalid-client-metadata-error.js'
import { InvalidRequestError } from '../errors/invalid-request-error.js'
import { JOSE5_CLIENT_AUTH_THUMBPRINTS } from './_jose5-thumbprints.test.js'
import { Client } from './client.js'

// Lets a test make the untrusted-key verifier fail as only our own platform
// could (no request object verification computes a digest)
const verifierFault = vi.hoisted(() => ({ error: undefined as unknown }))

vi.mock('@atproto/jwk', async (importOriginal) => {
  const actual = await importOriginal<typeof JwkModule>()
  const verifyJwtWithJwks: typeof actual.verifyJwtWithJwks = async (
    ...args
  ) => {
    if (verifierFault.error !== undefined) throw verifierFault.error
    return actual.verifyJwtWithJwks(...args)
  }
  return { ...actual, verifyJwtWithJwks }
})

const now = () => Math.floor(Date.now() / 1e3)

function createClient(
  jwks: Jwks,
  {
    alg = 'ES256',
    inline = true,
    metadata,
  }: {
    alg?: string
    /** The JWK Set is in the metadata, rather than fetched from "jwks_uri" */
    inline?: boolean
    metadata?: Record<string, unknown>
  } = {},
): Client {
  return new Client(
    CLIENT_ID,
    {
      ...clientMetadata,
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: alg,
      ...(inline ? { jwks } : { jwks_uri: 'https://client.example/jwks.json' }),
      ...metadata,
    } as OAuthClientMetadata,
    inline ? undefined : jwks,
    { isFirstParty: false, isTrusted: false },
  )
}

async function createAssertion(
  key: JwsKey,
  alg: JwsAlgorithm,
  {
    header,
    payload,
  }: { header?: Record<string, unknown>; payload?: JwtPayload } = {},
) {
  return key.createJwt(
    { alg, ...header },
    {
      iss: CLIENT_ID,
      sub: CLIENT_ID,
      aud: ISSUER,
      jti: randomUUID(),
      iat: now(),
      exp: now() + 60,
      ...payload,
    },
  )
}

function authenticate(client: Client, assertion: string) {
  return client.authenticate(
    {
      client_id: CLIENT_ID,
      client_assertion_type: CLIENT_ASSERTION_TYPE_JWT_BEARER,
      client_assertion: assertion,
    } as OAuthClientCredentials,
    { authorizationServerIdentifier: ISSUER },
  )
}

async function es256Client() {
  const key = await generateKey(['ES256'], { kid: 'key-1' })
  const keyset = new Keyset([key])
  return { key, client: createClient(keyset.toJSON()) }
}

async function expectInvalidClient(
  promise: Promise<unknown>,
  cause?: new (...args: never[]) => JwtVerifyError,
) {
  await expect(promise).rejects.toSatisfy((err) => {
    assert(err instanceof InvalidClientError)
    expect(err.error_description).toMatch(
      /^Validation of "client_assertion" failed: /,
    )
    expect(err.cause).toBeInstanceOf(cause ?? JwtVerifyError)
    return true
  })
}

describe(Client, () => {
  describe('authenticate', () => {
    test.each(['ES256', 'RS256'] as const)(
      'accepts assertions signed with %s, against the served and the inlined JWKS',
      async (alg) => {
        const keyset = new Keyset([await generateKey([alg], { kid: 'key-1' })])

        const [key] = keyset.list({ alg: [alg], usage: 'sign' })
        const found = keyset.findPrivateKey({
          usage: 'sign',
          kid: key.kid,
          alg: [alg],
        })
        const jwt = await found.key.createJwt(
          { alg: found.alg },
          {
            iss: CLIENT_ID,
            sub: CLIENT_ID,
            aud: ISSUER,
            jti: randomUUID(),
            iat: now(),
            exp: now() + 60,
          },
        )

        const served: Jwks = JSON.parse(JSON.stringify(keyset.publicJwks))
        for (const [jwks, inline] of [
          [served, false],
          [keyset.toJSON(), true],
        ] as const) {
          const { protectedHeader } = await verifyJwtWithJwks(jwt, jwks, {
            typ: [null, 'client-authentication+jwt'],
            issuer: CLIENT_ID,
            subject: CLIENT_ID,
            audience: { sole: ISSUER },
            algorithms: [alg],
            requireKid: true,
            platform: jwkPlatform,
          })
          expect(protectedHeader).toEqual({ alg, kid: 'key-1' })

          const { clientAuth } = await authenticate(
            createClient(jwks, { alg, inline }),
            jwt,
          )
          expect(clientAuth).toMatchObject({
            method: 'private_key_jwt',
            alg,
            kid: 'key-1',
          })
        }
      },
    )

    // The "jkt" and "alg" stored with each session must not change (they are
    // compared, exactly, on refresh)
    test.each(JOSE5_CLIENT_AUTH_THUMBPRINTS)(
      'keeps the thumbprint jose 5 computed for $note keys',
      async ({ alg, privateJwk, jkt }) => {
        const key = importKey(privateJwk, { kid: 'key-1', alg })
        const client = createClient(new Keyset([key]).toJSON(), { alg })

        const { clientAuth } = await authenticate(
          client,
          await createAssertion(key, alg),
        )

        expect(clientAuth).toMatchObject({
          method: 'private_key_jwt',
          alg,
          jkt,
        })
      },
    )

    it('returns the replay window and the SHA-256 thumbprint of the key', async () => {
      const { key, client } = await es256Client()
      const iat = now()
      const exp = iat + 30

      const result = await authenticate(
        client,
        await createAssertion(key, 'ES256', { payload: { iat, exp } }),
      )

      assert('acceptableUntil' in result)
      expect(result.acceptableUntil).toBe(exp)
      expect(result.jktSha256).toBe(await key.deriveJwkThumbprint('sha256'))
      expect(result.clientAuth.exp).toBe(exp)
    })

    it('accepts fractional "iat" and "exp"', async () => {
      const { key, client } = await es256Client()
      const iat = now() - 0.5
      const exp = now() + 30.5

      const result = await authenticate(
        client,
        await createAssertion(key, 'ES256', { payload: { iat, exp } }),
      )

      assert('acceptableUntil' in result)
      expect(result.acceptableUntil).toBe(Math.floor(exp))
    })

    test.each([
      { note: 'no "exp"', payload: { exp: undefined } },
      { note: 'no "jti"', payload: { jti: undefined } },
      { note: 'no "iat"', payload: { iat: undefined } },
      { note: 'an expired "exp"', payload: { exp: now() - 1 } },
      { note: 'an old "iat"', payload: { iat: now() - 120 } },
      { note: 'another issuer', payload: { iss: 'https://other.example' } },
      { note: 'another subject', payload: { sub: 'https://other.example' } },
      {
        note: 'the token endpoint as audience',
        payload: { aud: `${ISSUER}/oauth/token` },
      },
      {
        note: 'the issuer among other audiences',
        payload: { aud: [ISSUER, 'https://other.example'] },
      },
      { note: 'another "typ"', header: { typ: 'dpop+jwt' } },
    ])('rejects an assertion with $note', async ({ header, payload }) => {
      const { key, client } = await es256Client()

      await expectInvalidClient(
        authenticate(
          client,
          await createAssertion(key, 'ES256', {
            header,
            payload: payload as JwtPayload,
          }),
        ),
      )
    })

    test.each([
      { note: 'the issuer as sole audience', payload: { aud: [ISSUER] } },
      { note: 'an untyped header', header: { typ: 'JWT' } },
      {
        note: 'the "client-authentication+jwt" type',
        header: { typ: 'client-authentication+jwt' },
      },
    ])('accepts an assertion with $note', async ({ header, payload }) => {
      const { key, client } = await es256Client()

      await expect(
        authenticate(
          client,
          await createAssertion(key, 'ES256', {
            header,
            payload: payload as JwtPayload,
          }),
        ),
      ).resolves.toHaveProperty('clientAuth.method', 'private_key_jwt')
    })

    it('rejects an assertion signed with another algorithm than the registered one', async () => {
      const es256 = await generateKey(['ES256'], { kid: 'key-1' })
      const es384 = await generateKey(['ES384'], { kid: 'key-2' })
      const client = createClient(new Keyset([es256, es384]).toJSON(), {
        alg: 'ES256',
      })

      await expectInvalidClient(
        authenticate(client, await createAssertion(es384, 'ES384')),
        JwsAlgorithmNotAllowedError,
      )
    })

    it('requires a "kid", before verifying the signature', async () => {
      const key = await generateKey(['ES256'])
      const client = createClient({
        keys: [{ ...key.publicJwk!, kid: 'key-1' }],
      })
      const assertion = await createAssertion(key, 'ES256')
      // An invalid signature, which must not be what is reported
      const forged = `${assertion.slice(0, assertion.lastIndexOf('.'))}.${'A'.repeat(86)}`

      await expectInvalidClient(authenticate(client, forged), JwsInvalidError)
      await expect(authenticate(client, forged)).rejects.toSatisfy((err) => {
        assert(err instanceof InvalidClientError)
        expect(err.error_description).toMatch(/"kid"/)
        return true
      })
    })

    it('tries every key of a duplicate "kid"', async () => {
      const other = await generateKey(['ES256'], { kid: 'key-1' })
      const key = await generateKey(['ES256'], { kid: 'key-1' })
      const client = createClient({ keys: [other.publicJwk!, key.publicJwk!] })

      await expect(
        authenticate(client, await createAssertion(key, 'ES256')),
      ).resolves.toHaveProperty('clientAuth.kid', 'key-1')
    })

    it('rejects (400) an assertion that no key of a duplicate "kid" verifies', async () => {
      const a = await generateKey(['ES256'], { kid: 'key-1' })
      const b = await generateKey(['ES256'], { kid: 'key-1' })
      const signer = await generateKey(['ES256'], { kid: 'key-1' })
      const client = createClient({ keys: [a.publicJwk!, b.publicJwk!] })

      const promise = authenticate(
        client,
        await createAssertion(signer, 'ES256'),
      )

      await expectInvalidClient(promise, JwsSignatureError)
      await expect(promise.catch(buildErrorStatus)).resolves.toBe(400)
    })

    it('refuses an algorithm this server does not verify', async () => {
      const { key } = await es256Client()
      // e.g. metadata cached before the algorithm was checked at load time
      const client = createClient(new Keyset([key]).toJSON(), { alg: 'HS256' })

      await expect(
        authenticate(client, await createAssertion(key, 'ES256')),
      ).rejects.toBeInstanceOf(InvalidClientMetadataError)
    })

    it('lets a platform digest fault through, as a server error', async () => {
      const { key, client } = await es256Client()
      const assertion = await createAssertion(key, 'ES256')

      // The class of the keys the verifier imports
      const proto = Object.getPrototypeOf(importKey(key.publicJwk!))
      using _ = vi
        .spyOn(proto as { digest(): Uint8Array }, 'digest')
        .mockImplementation(() => {
          throw new Error('digest failed')
        })

      const promise = authenticate(client, assertion)

      await expect(promise).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(InvalidClientError)
        return true
      })
      await expect(promise.catch(buildErrorStatus)).resolves.toBe(500)
    })
  })

  describe('decodeRequestObject', () => {
    async function createRequestObject(
      key: JwsKey,
      alg: JwsAlgorithm,
      payload: JwtPayload = {},
      header: Record<string, unknown> = {},
    ) {
      return key.createJwt(
        { alg, typ: 'oauth-authz-req+jwt', ...header },
        {
          iss: CLIENT_ID,
          aud: ISSUER,
          jti: randomUUID(),
          iat: now(),
          client_id: CLIENT_ID,
          response_type: 'code',
          ...payload,
        },
      )
    }

    // Untyped, as clients send them today, or typed (RFC 9101 §10.8)
    test.each([
      { note: 'the "oauth-authz-req+jwt" type', header: {} },
      { note: 'no "typ"', header: { typ: undefined } },
      { note: 'an untyped header', header: { typ: 'JWT' } },
    ])(
      'decodes a request object signed by a client key, with $note',
      async ({ header }) => {
        const { key, client } = await es256Client()
        const jar = await createRequestObject(key, 'ES256', {}, header)

        const { payload } = await client.decodeRequestObject(jar, ISSUER)

        expect(payload).toMatchObject({
          iss: CLIENT_ID,
          response_type: 'code',
        })
      },
    )

    test.each([
      { note: 'another key', other: true },
      { note: 'no "jti"', payload: { jti: undefined } },
      { note: 'another audience', payload: { aud: 'https://other.example' } },
      { note: 'another issuer', payload: { iss: 'https://other.example' } },
      { note: 'an old "iat"', payload: { iat: now() - 120 } },
      { note: 'another "typ"', header: { typ: 'dpop+jwt' } },
    ])(
      'rejects a request object with $note',
      async ({ other, payload, header }) => {
        const { key, client } = await es256Client()
        const signer = other
          ? await generateKey(['ES256'], { kid: 'key-1' })
          : key
        const jar = await createRequestObject(
          signer,
          'ES256',
          payload as JwtPayload,
          header,
        )

        const promise = client.decodeRequestObject(jar, ISSUER)

        await expect(promise).rejects.toSatisfy((err) => {
          assert(err instanceof InvalidRequestError)
          expect(err.error_description).toMatch(/^Invalid "request" object: /)
          expect(err.cause).toBeInstanceOf(JwtVerifyError)
          return true
        })
        await expect(promise.catch(buildErrorStatus)).resolves.toBe(400)
      },
    )

    it('enforces the registered request_object_signing_alg', async () => {
      const es256 = await generateKey(['ES256'], { kid: 'key-1' })
      const es384 = await generateKey(['ES384'], { kid: 'key-2' })
      const client = createClient(new Keyset([es256, es384]).toJSON(), {
        metadata: { request_object_signing_alg: 'ES256' },
      })

      await expect(
        client.decodeRequestObject(
          await createRequestObject(es384, 'ES384'),
          ISSUER,
        ),
      ).rejects.toBeInstanceOf(InvalidRequestError)
      await expect(
        client.decodeRequestObject(
          await createRequestObject(es256, 'ES256'),
          ISSUER,
        ),
      ).resolves.toBeTruthy()
    })

    it('refuses unsigned request objects', async () => {
      const { key } = await es256Client()
      const client = createClient(new Keyset([key]).toJSON(), {
        metadata: { request_object_signing_alg: 'none' },
      })

      await expect(
        client.decodeRequestObject(
          await createRequestObject(key, 'ES256'),
          ISSUER,
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof InvalidRequestError)
        expect(err.error_description).toBe(
          'Unsigned request objects are not supported',
        )
        return true
      })
    })

    it('lets an internal fault through, as a server error', async () => {
      const { key, client } = await es256Client()
      const jar = await createRequestObject(key, 'ES256')

      verifierFault.error = new JwkError('Unable to compute the digest')
      onTestFinished(() => {
        verifierFault.error = undefined
      })

      const promise = client.decodeRequestObject(jar, ISSUER)

      await expect(promise).rejects.toSatisfy((err) => {
        assert(err instanceof JoseInternalError)
        expect(err).not.toBeInstanceOf(InvalidRequestError)
        return true
      })
      await expect(promise.catch(buildErrorStatus)).resolves.toBe(500)
    })
  })
})
