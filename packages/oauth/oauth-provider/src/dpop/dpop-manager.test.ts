import {
  type KeyObject,
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign,
} from 'node:crypto'
import { assert, describe, expect, it, onTestFinished, test, vi } from 'vitest'
import {
  JoseInternalError,
  JwkError,
  type JwsAlgorithm,
  type JwsKey,
  type JwtPayload,
  JwtVerifyError,
} from '@atproto/jwk'
import type * as JwkNodeModule from '@atproto/jwk-node'
import { generateKey, getSupportedAlgorithms } from '@atproto/jwk-node'
import { InvalidDpopProofError } from '../errors/invalid-dpop-proof-error.js'
import { DPOP_MAX_JWS_LENGTH } from '../lib/jws-algorithms.js'
import { DPOP_NONCE_MAX_AGE } from '../oauth-constants.js'
import { DpopManager } from './dpop-manager.js'

// Lets a test make the platform's digest fail
const platformFault = vi.hoisted(() => ({ digest: false }))

vi.mock('@atproto/jwk-node', async (importOriginal) => {
  const actual = await importOriginal<typeof JwkNodeModule>()
  const { JwkError } = await import('@atproto/jwk')
  const digest: typeof actual.digest = (hash, data) => {
    if (platformFault.digest) throw new JwkError('Unable to compute the digest')
    return actual.digest(hash, data)
  }
  return {
    ...actual,
    digest,
    jwkPlatform: Object.freeze({ ...actual.jwkPlatform, digest }),
  }
})

const HTM = 'POST'
const HTU = 'https://pds.example/oauth/token'
const URL_ = new URL(HTU)

const now = () => Math.floor(Date.now() / 1e3)

const manager = new DpopManager({ dpopSecret: false })

const checkProof = (proof: string, accessToken?: string) =>
  manager.checkProof(HTM, URL_, { dpop: proof }, accessToken)

async function createProof(
  key: JwsKey,
  alg: JwsAlgorithm,
  {
    header,
    payload,
  }: { header?: Record<string, unknown>; payload?: JwtPayload } = {},
) {
  return key.createJwt(
    { alg, typ: 'dpop+jwt', jwk: key.bareJwk, ...header },
    { iat: now(), jti: randomUUID(), htm: HTM, htu: HTU, ...payload },
  )
}

const b64u = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * A P-256 proof whose header is not checked by the signing side (our own
 * createJwt refuses some of the headers under test).
 */
function createRawProof(
  privateKey: KeyObject,
  header: Record<string, unknown>,
  payload: Record<string, unknown> = {
    iat: now(),
    jti: randomUUID(),
    htm: HTM,
    htu: HTU,
  },
) {
  const input = `${b64u(header)}.${b64u(payload)}`
  const signature = sign('sha256', Buffer.from(input), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return `${input}.${signature.toString('base64url')}`
}

function p256() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { d, ...jwk } = privateKey.export({ format: 'jwk' })
  return { privateKey, jwk, d: d! }
}

async function expectInvalidProof(promise: Promise<unknown>, message?: RegExp) {
  await expect(promise).rejects.toSatisfy((err) => {
    assert(err instanceof InvalidDpopProofError)
    if (message) expect(err.error_description).toMatch(message)
    return true
  })
}

describe(DpopManager, () => {
  describe('checkProof', () => {
    it('returns the jti, thumbprint and acceptance window of a valid proof', async () => {
      const key = await generateKey(['ES256'])
      const iat = now()
      const jti = randomUUID()
      const proof = await createProof(key, 'ES256', { payload: { iat, jti } })

      const result = await checkProof(proof)

      expect(result).toEqual({
        jti,
        jkt: await key.deriveJwkThumbprint(),
        htm: HTM,
        htu: HTU,
        // maxTokenAge (10 s), plus the clock tolerance, plus one second
        acceptableUntil: iat + 10 + DPOP_NONCE_MAX_AGE / 1e3 + 1,
      })
      expect(Object.isFrozen(result)).toBe(true)
    })

    it('ignores requests without a proof', async () => {
      await expect(manager.checkProof(HTM, URL_, {})).resolves.toBeNull()
    })

    // ML-DSA where the platform has it (Node ≥ 24.7)
    test.each(
      (
        [
          'ES256',
          'ES256K',
          'Ed25519',
          'EdDSA',
          'PS256',
          'RS256',
          'ML-DSA-44',
          'ML-DSA-87',
        ] as const
      )
        .filter((alg) => getSupportedAlgorithms().includes(alg))
        .map((alg) => ({ note: alg, alg })),
    )('accepts $note proofs', async ({ alg }) => {
      const key = await generateKey([alg])

      const proof = await createProof(key, alg)

      await expect(checkProof(proof)).resolves.toHaveProperty(
        'jkt',
        await key.deriveJwkThumbprint(),
      )
    })

    it('accepts a "typ" that only differs by case or prefix', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', {
        header: { typ: 'application/DPoP+JWT' },
      })

      await expect(checkProof(proof)).resolves.not.toBeNull()
    })

    test.each([
      { note: 'another "typ"', header: { typ: 'JWT' } },
      { note: 'no "typ"', header: { typ: undefined } },
    ])('rejects a proof with $note', async ({ header }) => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', { header })

      await expectInvalidProof(checkProof(proof), /^Failed to verify/)
    })

    test.each([
      { note: '"iat"', claim: 'iat' },
      { note: '"jti"', claim: 'jti' },
      { note: '"htm"', claim: 'htm' },
      { note: '"htu"', claim: 'htu' },
    ] as const)('rejects a proof without $note', async ({ claim }) => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', {
        payload: { [claim]: undefined },
      })

      await expectInvalidProof(checkProof(proof), /^Failed to verify/)
    })

    it('rejects an old proof', async () => {
      const key = await generateKey(['ES256'])
      const iat = now() - 10 - DPOP_NONCE_MAX_AGE / 1e3 - 2
      const proof = await createProof(key, 'ES256', { payload: { iat } })

      await expectInvalidProof(checkProof(proof), /^Failed to verify/)
    })

    it('rejects a proof longer than DPOP_MAX_JWS_LENGTH', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', {
        payload: { padding: 'x'.repeat(DPOP_MAX_JWS_LENGTH) },
      })

      await expectInvalidProof(checkProof(proof), /^Failed to verify/)
    })

    it('rejects a proof for another method', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', { payload: { htm: 'GET' } })

      await expectInvalidProof(checkProof(proof), /"htm" mismatch/)
    })

    test.each([
      {
        note: 'a query',
        htu: `${HTU}?foo=bar`,
        message: /Query string not allowed/,
      },
      {
        note: 'a fragment',
        htu: `${HTU}#foo`,
        message: /Fragment not allowed/,
      },
      {
        note: 'an empty query',
        htu: `${HTU}?`,
        message: /Query string not allowed/,
      },
      {
        note: 'an empty fragment',
        htu: `${HTU}#`,
        message: /Fragment not allowed/,
      },
      {
        note: 'credentials',
        htu: 'https://user:pass@pds.example/oauth/token',
        message: /Credentials not allowed/,
      },
      {
        note: 'another protocol',
        htu: 'wss://pds.example/oauth/token',
        message: /Only http: and https:/,
      },
      { note: 'no URL', htu: 'not a url', message: /Invalid DPoP "htu"/ },
      {
        note: 'another URL',
        htu: 'https://pds.example/oauth/par',
        message: /"htu" mismatch/,
      },
    ])('rejects an "htu" with $note', async ({ htu, message }) => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', { payload: { htu } })

      await expectInvalidProof(checkProof(proof), message)
    })

    it('rejects an "htu" with a query, even one matching the request', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', {
        payload: { htu: `${HTU}?foo=bar` },
      })

      await expectInvalidProof(
        manager.checkProof(HTM, new URL(`${HTU}?foo=bar`), { dpop: proof }),
        /Query string not allowed/,
      )
    })

    it('compares the "htu" after normalization', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256', {
        payload: { htu: 'HTTPS://PDS.example:443/oauth/./token' },
      })

      await expect(checkProof(proof)).resolves.not.toBeNull()
    })

    describe('"ath"', () => {
      const accessToken = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'
      // base64url(sha256(accessToken))
      const ath = createHash('sha256').update(accessToken).digest('base64url')

      it('binds the proof to the access token', async () => {
        const key = await generateKey(['ES256'])
        const proof = await createProof(key, 'ES256', { payload: { ath } })

        await expect(checkProof(proof, accessToken)).resolves.not.toBeNull()
        await expectInvalidProof(
          checkProof(proof, `${accessToken}x`),
          /"ath" mismatch/,
        )
      })

      it('is required with an access token', async () => {
        const key = await generateKey(['ES256'])
        const proof = await createProof(key, 'ES256')

        await expectInvalidProof(checkProof(proof, accessToken), /"ath"/)
      })

      it('is not allowed without an access token', async () => {
        const key = await generateKey(['ES256'])
        const proof = await createProof(key, 'ES256', { payload: { ath } })

        await expectInvalidProof(checkProof(proof), /"ath" claim not allowed/)
      })
    })

    describe('embedded key policy', () => {
      test.each([
        {
          note: 'a private key',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: { ...k.jwk, d: k.d },
          }),
        },
        {
          note: 'an encryption key',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: { ...k.jwk, use: 'enc' },
          }),
        },
        {
          note: 'a key not for verifying',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: { ...k.jwk, key_ops: ['encrypt'] },
          }),
        },
        {
          note: 'a key bound to another algorithm',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: { ...k.jwk, alg: 'ES384' },
          }),
        },
        {
          note: 'a padded coordinate',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: { ...k.jwk, x: `${k.jwk.x}=` },
          }),
        },
        { note: 'no key', header: () => ({ jwk: undefined }) },
        {
          note: 'a "jku"',
          header: (k: ReturnType<typeof p256>) => ({
            jwk: k.jwk,
            jku: 'https://attacker.example/jwks.json',
          }),
        },
      ])('rejects $note', async ({ header }) => {
        const k = p256()
        const proof = createRawProof(k.privateKey, {
          alg: 'ES256',
          typ: 'dpop+jwt',
          ...header(k),
        })

        await expect(checkProof(proof)).rejects.toSatisfy((err) => {
          assert(err instanceof InvalidDpopProofError)
          expect(err.cause).toBeInstanceOf(JwtVerifyError)
          return true
        })
      })

      it('accepts the same key, well formed', async () => {
        const k = p256()
        const proof = createRawProof(k.privateKey, {
          alg: 'ES256',
          typ: 'dpop+jwt',
          jwk: k.jwk,
        })

        await expect(checkProof(proof)).resolves.not.toBeNull()
      })

      test.each([
        { note: 'a symmetric algorithm', alg: 'HS256' },
        { note: 'no algorithm', alg: 'none' },
        { note: 'an unknown algorithm', alg: 'ES999' },
      ])('rejects $note', async ({ alg }) => {
        const k = p256()
        const header = { alg, typ: 'dpop+jwt', jwk: k.jwk }
        const payload = { iat: now(), jti: randomUUID(), htm: HTM, htu: HTU }
        const proof = `${b64u(header)}.${b64u(payload)}.${'A'.repeat(43)}`

        await expectInvalidProof(checkProof(proof), /^Failed to verify/)
      })
    })

    it('lets a platform fault through, as a server error', async () => {
      const key = await generateKey(['ES256'])
      const proof = await createProof(key, 'ES256')

      platformFault.digest = true
      onTestFinished(() => {
        platformFault.digest = false
      })

      await expect(checkProof(proof)).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).toBeInstanceOf(JoseInternalError)
        expect(err).not.toBeInstanceOf(InvalidDpopProofError)
        return true
      })
    })
  })
})
