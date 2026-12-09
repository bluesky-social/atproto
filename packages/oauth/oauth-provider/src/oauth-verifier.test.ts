import { createHash, randomUUID } from 'node:crypto'
import { assert, describe, expect, it, onTestFinished, test, vi } from 'vitest'
import { JwkError, type JwsKey, Keyset } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import type { DeviceId } from './device/device-id.js'
import { buildErrorStatus } from './errors/error-parser.js'
import { InvalidDpopProofError } from './errors/invalid-dpop-proof-error.js'
import { InvalidTokenError } from './errors/invalid-token-error.js'
import { DPOP_NONCE_MAX_AGE } from './oauth-constants.js'
import { type DecodeTokenHook, OAuthVerifier } from './oauth-verifier.js'
import type { TokenId } from './token/token-id.js'

const ISSUER = 'https://pds.example'
const RESOURCE = new URL('https://pds.example/xrpc/com.example.query')
const SUB = 'did:plc:2ihkmqhirw5tturitpdyf2fa'

const now = () => Math.floor(Date.now() / 1e3)

async function setupVerifier(onDecodeToken?: DecodeTokenHook) {
  const key = await generateKey(['ES256'], { kid: 'k1' })
  const verifier = new OAuthVerifier({
    issuer: ISSUER,
    keyset: new Keyset([key]),
    dpopSecret: false,
    onDecodeToken,
  })
  return { key, verifier }
}

const createAccessToken = (
  verifier: OAuthVerifier,
  jkt?: string,
  lifetime = 60,
) =>
  verifier.signer.createAccessToken({
    sub: SUB,
    jti: `tok-${randomUUID().replaceAll('-', '')}` as TokenId,
    iat: now(),
    exp: now() + lifetime,
    ...(jkt && { cnf: { jkt } }),
  })

const createDpopProof = async (
  dpopKey: JwsKey,
  accessToken: string,
  payload: { iat?: number; exp?: number } = {},
) =>
  dpopKey.createJwt(
    { alg: 'ES256', typ: 'dpop+jwt', jwk: dpopKey.bareJwk },
    {
      iat: now(),
      jti: randomUUID(),
      htm: 'GET',
      htu: RESOURCE.href,
      ath: createHash('sha256').update(accessToken).digest('base64url'),
      ...payload,
    },
  )

const tokenTypes = [
  {
    note: 'a Bearer token',
    headers: async (verifier: OAuthVerifier) => ({
      authorization: `Bearer ${await createAccessToken(verifier)}`,
    }),
  },
  {
    note: 'a DPoP-bound token',
    headers: async (verifier: OAuthVerifier) => {
      const dpopKey = await generateKey(['ES256'])
      const token = await createAccessToken(
        verifier,
        await dpopKey.deriveJwkThumbprint(),
      )
      return {
        authorization: `DPoP ${token}`,
        dpop: await createDpopProof(dpopKey, token),
      }
    },
  },
]

describe(OAuthVerifier, () => {
  describe('authenticateRequest', () => {
    test.each(tokenTypes)('authenticates $note', async ({ headers }) => {
      const { verifier } = await setupVerifier()

      await expect(
        verifier.authenticateRequest('GET', RESOURCE, await headers(verifier)),
      ).resolves.toMatchObject({ iss: ISSUER, sub: SUB })
    })

    test.each(tokenTypes)(
      'lets a fault of its own keyset through, as a server error, for $note',
      async ({ headers }) => {
        const { key, verifier } = await setupVerifier()
        const requestHeaders = await headers(verifier)
        using _ = vi
          .spyOn(key, 'verifyJws')
          .mockRejectedValue(new JwkError('Unable to verify'))

        const promise = verifier.authenticateRequest(
          'GET',
          RESOURCE,
          requestHeaders,
        )

        await expect(promise).rejects.toBeInstanceOf(JwkError)
        await expect(promise.catch(buildErrorStatus)).resolves.toBe(500)
      },
    )

    it('rejects a replayed DPoP proof', async () => {
      const { verifier } = await setupVerifier()
      const headers = await tokenTypes[1].headers(verifier)

      await verifier.authenticateRequest('GET', RESOURCE, headers)

      await expect(
        verifier.authenticateRequest('GET', RESOURCE, headers),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof InvalidDpopProofError)
        expect(err.error_description).toBe('DPoP proof replayed')
        return true
      })
    })

    // The proof is accepted, and its jti remembered, until the earlier of
    // floor(exp) + clockTolerance and floor(iat) + maxTokenAge (10 s) +
    // clockTolerance + 1 (the whole second after the last one accepted)
    test.each([
      {
        note: 'its "iat"',
        claims: () => ({}),
        until: (iat: number) => iat + 10 + DPOP_NONCE_MAX_AGE / 1e3 + 1,
        error: /^Failed to verify DPoP proof: "iat" claim timestamp check/,
      },
      {
        note: 'its "exp"',
        claims: (iat: number) => ({ exp: iat + 5 }),
        until: (iat: number) => iat + 5 + DPOP_NONCE_MAX_AGE / 1e3,
        error: /^Failed to verify DPoP proof: "exp" claim timestamp check/,
      },
    ])(
      'remembers the jti of a DPoP proof for as long as $note accepts it',
      async ({ claims, until: getUntil, error }) => {
        const { verifier } = await setupVerifier()
        const dpopKey = await generateKey(['ES256'])
        const unique = vi.spyOn(verifier.replayManager['replayStore'], 'unique')

        // Mid-second, so that the time frame is not a whole number of seconds
        const iat = now()
        const start = iat * 1e3 + 500
        const until = getUntil(iat)
        vi.useFakeTimers({ now: start, toFake: ['Date'] })
        onTestFinished(() => {
          vi.useRealTimers()
        })

        const token = await createAccessToken(
          verifier,
          await dpopKey.deriveJwkThumbprint(),
          3600,
        )
        const headers = {
          authorization: `DPoP ${token}`,
          dpop: await createDpopProof(dpopKey, token, {
            iat,
            ...claims(iat),
          }),
        }

        await expect(
          verifier.authenticateRequest('GET', RESOURCE, headers),
        ).resolves.toMatchObject({ sub: SUB })
        expect(unique).toHaveBeenCalledExactlyOnceWith(
          'DPoP',
          expect.any(String),
          until * 1e3 - start,
        )

        // Still accepted, and replayed
        vi.setSystemTime(until * 1e3 - 1)
        await expect(
          verifier.authenticateRequest('GET', RESOURCE, headers),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof InvalidDpopProofError)
          expect(err.error_description).toBe('DPoP proof replayed')
          return true
        })

        // No longer accepted
        vi.setSystemTime(until * 1e3)
        await expect(
          verifier.authenticateRequest('GET', RESOURCE, headers),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof InvalidDpopProofError)
          expect(err.error_description).toMatch(error)
          return true
        })
      },
    )

    it('rejects an ephemeral token (401)', async () => {
      const { verifier } = await setupVerifier()
      const token = await verifier.signer.createEphemeralToken({
        sub: SUB,
        deviceId: `dev-${'a'.repeat(32)}` as DeviceId,
      })

      await expect(
        verifier.authenticateRequest('GET', RESOURCE, {
          authorization: `Bearer ${token}`,
        }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof InvalidTokenError)
        expect(err.statusCode).toBe(401)
        return true
      })
    })

    it('reports a token that is not an access token as invalid_token (401)', async () => {
      const { verifier } = await setupVerifier()
      // Signed by the keyset, but without "jti"
      const token = await verifier.signer.sign(
        { typ: 'at+jwt' },
        { sub: SUB, iat: now(), exp: now() + 60 },
      )

      await expect(
        verifier.authenticateRequest('GET', RESOURCE, {
          authorization: `Bearer ${token}`,
        }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof InvalidTokenError)
        expect(err.statusCode).toBe(401)
        expect(err.error).toBe('invalid_token')
        // Not the JSON of a ZodError
        expect(err.error_description).toBe('unexpected "jti" claim value')
        return true
      })
    })

    it('keeps an InvalidTokenError thrown by the onDecodeToken hook (401)', async () => {
      const hookError = new InvalidTokenError(
        'Bearer',
        'Invalid scope reference',
      )
      const { verifier } = await setupVerifier(() => {
        throw hookError
      })

      await expect(
        verifier.authenticateRequest('GET', RESOURCE, {
          authorization: `Bearer ${await createAccessToken(verifier)}`,
        }),
      ).rejects.toBe(hookError)
    })
  })
})
