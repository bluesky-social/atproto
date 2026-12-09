import {
  type JsonWebKey,
  createHash,
  createPublicKey,
  verify,
} from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JwkError,
  JwkUnsupportedError,
  JwtCreateError,
  type JwtPayload,
  type JwtSignHeader,
} from '@atproto/oauth-client'
import NativeModule from '../ExpoAtprotoOAuthClientModule.js'
import { ExpoKey } from './expo-key.js'

// A node:crypto stand-in for the native module, which behaves as the iOS and
// Android ones do: digest implements sha256 only, generatePrivateJwk returns a
// P-256 JWK with a kid, and createJwt signs the given header and payload as is.
vi.mock('../ExpoAtprotoOAuthClientModule.js', async () => {
  const crypto = await import('node:crypto')
  const b64u = (data: string | Uint8Array) =>
    Buffer.from(data).toString('base64url')
  return {
    default: {
      async digest(data: Uint8Array, algo: string) {
        if (algo !== 'sha256') throw new Error(`Unsupported digest: ${algo}`)
        return new Uint8Array(crypto.hash('sha256', data, 'buffer'))
      },
      async getRandomValues(length: number) {
        return new Uint8Array(crypto.randomBytes(length))
      },
      async generatePrivateJwk(alg: string) {
        if (alg !== 'ES256') throw new Error(`Unsupported algorithm: ${alg}`)
        const { privateKey } = crypto.generateKeyPairSync('ec', {
          namedCurve: 'P-256',
        })
        const { x, y, d } = privateKey.export({ format: 'jwk' })
        return {
          kty: 'EC',
          crv: 'P-256',
          kid: crypto.randomUUID(),
          x,
          y,
          d,
          alg,
        }
      },
      async createJwt(header: string, payload: string, jwk: JsonWebKey) {
        const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' })
        const input = `${b64u(header)}.${b64u(payload)}`
        const signature = crypto.sign('sha256', Buffer.from(input), {
          key,
          dsaEncoding: 'ieee-p1363',
        })
        return `${input}.${b64u(signature)}`
      },
    },
  }
})

/** Verifies `token` with the key's public JWK, and returns its decoded parts */
function verifyWith(key: ExpoKey, token: string) {
  const [header, payload, signature] = token.split('.')
  const valid = verify(
    'sha256',
    Buffer.from(`${header}.${payload}`),
    {
      key: createPublicKey({ key: key.publicJwk as JsonWebKey, format: 'jwk' }),
      dsaEncoding: 'ieee-p1363',
    },
    Buffer.from(signature, 'base64url'),
  )
  assert(valid, 'invalid signature')
  const decode = (part: string): unknown =>
    JSON.parse(Buffer.from(part, 'base64url').toString())
  return { header: decode(header), payload: decode(payload) }
}

describe(ExpoKey, () => {
  describe('generate', () => {
    it('generates an ES256 signing key with the native kid', async () => {
      const key = await ExpoKey.generate(['ES384', 'ES256'])
      expect(key.isPrivate).toBe(true)
      expect(key.algorithms).toEqual(['ES256'])
      expect(key.keyOps).toEqual(['sign'])
      expect(key.kid).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('throws JwkUnsupportedError without ES256', async () => {
      await expect(ExpoKey.generate(['ES384', 'EdDSA'])).rejects.toThrow(
        JwkUnsupportedError,
      )
    })

    it('wraps a native failure in a JwkError', async () => {
      const cause = new Error('native failure')
      using _ = vi
        .spyOn(NativeModule, 'generatePrivateJwk')
        .mockRejectedValue(cause)
      await expect(ExpoKey.generate(['ES256'])).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err.cause).toBe(cause)
        return true
      })
    })
  })

  describe('deriveJwkThumbprint', () => {
    it('computes the RFC 7638 thumbprint with the native digest', async () => {
      const key = await ExpoKey.generate(['ES256'])
      assert(key.jwk.kty === 'EC')
      const { crv, kty, x, y } = key.jwk
      const expected = createHash('sha256')
        .update(JSON.stringify({ crv, kty, x, y }))
        .digest('base64url')
      await expect(key.deriveJwkThumbprint()).resolves.toBe(expected)
    })

    it('throws JwkError when the native digest fails', async () => {
      const key = await ExpoKey.generate(['ES256'])
      await expect(key.deriveJwkThumbprint('sha512')).rejects.toThrow(JwkError)
    })
  })

  describe('createJwt', () => {
    it('signs a DPoP proof, with its kid stamped', async () => {
      const key = await ExpoKey.generate(['ES256'])
      const payload = {
        iat: Math.floor(Date.now() / 1000),
        jti: 'jti',
        htm: 'POST',
        htu: 'https://pds.example.com/xrpc/com.example.method',
      }
      const token = await key.createJwt(
        { alg: 'ES256', typ: 'dpop+jwt', jwk: key.bareJwk },
        payload,
      )
      expect(verifyWith(key, token)).toEqual({
        header: {
          alg: 'ES256',
          typ: 'dpop+jwt',
          jwk: key.bareJwk,
          kid: key.kid,
        },
        payload,
      })
    })

    it('signs fractional NumericDates unchanged', async () => {
      const key = await ExpoKey.generate(['ES256'])
      const payload = { iat: 1.5, nbf: 0, exp: 253402300799.5 }
      const token = await key.createJwt({ alg: 'ES256', kid: key.kid }, payload)
      expect(verifyWith(key, token).payload).toEqual(payload)
    })

    test.each<{ note: string; header: (key: ExpoKey) => JwtSignHeader }>([
      { note: 'an alg the key cannot use', header: () => ({ alg: 'ES384' }) },
      {
        note: 'another kid',
        header: () => ({ alg: 'ES256', kid: 'other' }),
      },
      {
        note: 'a private JWK in the header',
        header: (key) => ({
          alg: 'ES256',
          typ: 'dpop+jwt',
          jwk: key.jwk as JwtSignHeader['jwk'],
        }),
      },
      {
        note: 'a "toJSON" substituting a private JWK',
        header: (key) => ({
          alg: 'ES256',
          typ: 'dpop+jwt',
          jwk: key.bareJwk,
          toJSON: () => ({ alg: 'ES256', kid: key.kid, jwk: key.jwk }),
        }),
      },
      {
        note: 'a JWK whose "toJSON" substitutes a private JWK',
        header: (key) => ({
          alg: 'ES256',
          typ: 'dpop+jwt',
          jwk: Object.assign({ toJSON: () => key.jwk }, key.bareJwk),
        }),
      },
      {
        note: 'a "toJSON" substituting another kid',
        header: () => ({
          alg: 'ES256',
          toJSON: () => ({ alg: 'ES256', kid: 'other' }),
        }),
      },
      {
        note: 'a "toJSON" substituting another alg',
        header: (key) => ({
          alg: 'ES256',
          toJSON: () => ({ alg: 'ES384', kid: key.kid }),
        }),
      },
    ])('throws JwkError for $note', async ({ header }) => {
      const key = await ExpoKey.generate(['ES256'])
      using createJwt = vi.spyOn(NativeModule, 'createJwt')
      await expect(key.createJwt(header(key), {})).rejects.toSatisfy(
        (err) => err instanceof JwkError && !(err instanceof JwtCreateError),
      )
      expect(createJwt).not.toHaveBeenCalled()
    })

    test.each<{ note: string; signer: (key: ExpoKey) => ExpoKey }>([
      {
        // e.g. a stored DPoP JWK that lost its private member
        note: 'a public key',
        signer: ({ jwk }) => {
          assert(jwk.kty === 'EC' && jwk.crv === 'P-256')
          const { kty, crv, x, y, kid, alg } = jwk
          return new ExpoKey({ kty, crv, x, y, kid, alg })
        },
      },
      {
        note: 'a key whose "key_ops" lack "sign"',
        signer: ({ jwk }) => new ExpoKey({ ...jwk, key_ops: ['verify'] }),
      },
    ])('throws JwkError signing with $note', async ({ signer }) => {
      const key = signer(await ExpoKey.generate(['ES256']))
      using createJwt = vi.spyOn(NativeModule, 'createJwt')
      await expect(key.createJwt({ alg: 'ES256' }, {})).rejects.toSatisfy(
        (err) => err instanceof JwkError && !(err instanceof JwtCreateError),
      )
      expect(createJwt).not.toHaveBeenCalled()
    })

    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic

    test.each<{ note: string; payload: unknown }>([
      { note: 'a negative "iat"', payload: { iat: -1 } },
      { note: 'an "exp" from year 10000', payload: { exp: 253402300800 } },
      { note: 'an infinite "exp"', payload: { exp: Infinity } },
      { note: 'a NaN "nbf"', payload: { nbf: NaN } },
      { note: 'a string "exp"', payload: { exp: '1700000000' } },
      { note: 'a null "iat"', payload: { iat: null } },
      {
        note: 'a "toJSON" yielding an invalid "exp"',
        payload: { exp: 1, toJSON: () => ({ exp: -1 }) },
      },
      { note: 'a cyclic payload', payload: cyclic },
      { note: 'a payload that is not an object', payload: { toJSON: () => 1 } },
    ])('throws JwtCreateError for $note', async ({ payload }) => {
      const key = await ExpoKey.generate(['ES256'])
      using createJwt = vi.spyOn(NativeModule, 'createJwt')
      await expect(
        key.createJwt({ alg: 'ES256' }, payload as JwtPayload),
      ).rejects.toThrow(JwtCreateError)
      expect(createJwt).not.toHaveBeenCalled()
    })

    it('wraps a native failure in a JwtCreateError', async () => {
      const key = await ExpoKey.generate(['ES256'])
      const cause = new Error('native failure')
      using _ = vi.spyOn(NativeModule, 'createJwt').mockRejectedValue(cause)
      await expect(key.createJwt({ alg: 'ES256' }, {})).rejects.toSatisfy(
        (err) => {
          assert(err instanceof JwtCreateError)
          expect(err.cause).toBe(cause)
          return true
        },
      )
    })
  })
})
