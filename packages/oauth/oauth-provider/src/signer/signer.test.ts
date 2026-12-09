import { assert, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import {
  JwkNotFoundError,
  JwtClaimError,
  JwtCreateError,
  JwtVerifyError,
  Keyset,
  decodeJwtHeaderUnverified,
} from '@atproto/jwk'
import { generateKey, getSupportedAlgorithms } from '@atproto/jwk-node'
import type { DeviceId } from '../device/device-id.js'
import type { TokenId } from '../token/token-id.js'
import { Signer } from './signer.js'

const ISSUER = 'https://pds.example'
const SUB = 'did:plc:2ihkmqhirw5tturitpdyf2fa'
const JTI = `tok-${'0'.repeat(32)}` as TokenId
const DEVICE_ID = `dev-${'a'.repeat(32)}` as DeviceId

const now = () => Math.floor(Date.now() / 1e3)

const hasMlDsa = getSupportedAlgorithms().includes('ML-DSA-44')

async function es256Signer() {
  return new Signer(
    ISSUER,
    new Keyset([await generateKey(['ES256'], { kid: 'ec' })]),
  )
}

describe(Signer, () => {
  describe('header-borne tokens', () => {
    it.skipIf(!hasMlDsa)(
      'are signed with a short algorithm, even when the keyset prefers ML-DSA',
      async () => {
        const keyset = new Keyset([
          await generateKey(['ML-DSA-44'], { kid: 'pq' }),
          await generateKey(['ES256'], { kid: 'ec' }),
        ])
        // Left to itself, the keyset signs with ML-DSA
        expect(keyset.findPrivateKey({ usage: 'sign' }).alg).toBe('ML-DSA-44')

        const signer = new Signer(ISSUER, keyset)

        const accessToken = await signer.createAccessToken({
          sub: SUB,
          jti: JTI,
          iat: now(),
          exp: now() + 60,
        })
        expect(decodeJwtHeaderUnverified(accessToken)).toEqual({
          alg: 'ES256',
          typ: 'at+jwt',
          kid: 'ec',
        })
        await expect(
          signer.verifyAccessToken(accessToken),
        ).resolves.toBeTruthy()

        const ephemeralToken = await signer.createEphemeralToken({
          sub: SUB,
          deviceId: DEVICE_ID,
        })
        expect(decodeJwtHeaderUnverified(ephemeralToken)).toEqual({
          alg: 'ES256',
          typ: 'at+jwt',
          kid: 'ec',
        })
        await expect(
          signer.verifyEphemeralToken(ephemeralToken),
        ).resolves.toBeTruthy()
      },
    )

    it.skipIf(!hasMlDsa)(
      'cannot be signed by a keyset of ML-DSA keys only',
      async () => {
        const signer = new Signer(
          ISSUER,
          new Keyset([await generateKey(['ML-DSA-44'], { kid: 'pq' })]),
        )

        await expect(
          signer.createAccessToken({
            sub: SUB,
            jti: JTI,
            iat: now(),
            exp: now() + 60,
          }),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof JwtCreateError)
          expect(err.cause).toBeInstanceOf(JwkNotFoundError)
          return true
        })
      },
    )
  })

  describe('verifyAccessToken', () => {
    it('rejects an ephemeral token', async () => {
      const signer = await es256Signer()
      const ephemeralToken = await signer.createEphemeralToken({
        sub: SUB,
        deviceId: DEVICE_ID,
        exp: now() + 60,
      })

      await expect(
        signer.verifyAccessToken(ephemeralToken),
      ).rejects.toBeInstanceOf(JwtVerifyError)
    })

    it('reports a payload that is not an access token as a claim error', async () => {
      const signer = await es256Signer()
      // Signed by the provider's keyset, but without "jti"
      const token = await signer.sign(
        { typ: 'at+jwt' },
        { sub: SUB, iat: now(), exp: now() + 60 },
      )

      await expect(signer.verifyAccessToken(token)).rejects.toSatisfy((err) => {
        assert(err instanceof JwtClaimError)
        expect(err.claim).toBe('jti')
        expect(err.reason).toBe('invalid')
        expect(err.message).toBe('unexpected "jti" claim value')
        expect(err.cause).toBeInstanceOf(ZodError)
        return true
      })
    })

    it('accepts an expired token with ignoreExpiration', async () => {
      const signer = await es256Signer()
      const token = await signer.createAccessToken({
        sub: SUB,
        jti: JTI,
        iat: now() - 120,
        exp: now() - 60,
      })

      await expect(signer.verifyAccessToken(token)).rejects.toBeInstanceOf(
        JwtVerifyError,
      )
      await expect(
        signer.verifyAccessToken(token, { ignoreExpiration: true }),
      ).resolves.toHaveProperty('payload.jti', JTI)
    })
  })

  describe('verifyEphemeralToken', () => {
    it('rejects an access token', async () => {
      const signer = await es256Signer()
      const accessToken = await signer.createAccessToken({
        sub: SUB,
        jti: JTI,
        iat: now(),
        exp: now() + 60,
      })

      await expect(
        signer.verifyEphemeralToken(accessToken),
      ).rejects.toBeInstanceOf(JwtVerifyError)
    })
  })
})
