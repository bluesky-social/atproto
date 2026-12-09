import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
  type Key,
  isSymmetricJwsAlgorithm,
} from '@atproto/jwk'
import { DpopKeyUnsatisfiableError } from './errors/dpop-key-unsatisfiable-error.js'
import type { RuntimeImplementation } from './runtime-implementation.js'
import {
  DEFAULT_DPOP_ALGORITHMS,
  Runtime,
  resolveDpopAlgorithms,
} from './runtime.js'

// The algorithms of @atproto/jwk-node on Node 22 (no ML-DSA) and on 24.7+
const NODE_22: readonly JwsAlgorithm[] = JWS_ALGORITHMS.filter(
  (alg) => JWS_ALGORITHM_INFO[alg].family !== 'ml-dsa',
)
const NODE_24: readonly JwsAlgorithm[] = JWS_ALGORITHMS

const key = {} as Key

function makeRuntime(supported?: Iterable<string>) {
  const createKey = vi.fn((_algs: JwsAlgorithm[]) => key)
  const implementation: RuntimeImplementation = {
    createKey,
    getSupportedAlgorithms: supported ? () => supported : undefined,
    getRandomValues: (length) => crypto.getRandomValues(new Uint8Array(length)),
    digest: async (data, { name }) =>
      new Uint8Array(await crypto.subtle.digest(`SHA-${name.slice(3)}`, data)),
  }
  return { runtime: new Runtime(implementation), createKey }
}

describe(resolveDpopAlgorithms, () => {
  it('defaults to the short asymmetric session algorithms, ES256 first', () => {
    expect(resolveDpopAlgorithms()).toBe(DEFAULT_DPOP_ALGORITHMS)
    expect(DEFAULT_DPOP_ALGORITHMS).toEqual([
      'ES256',
      'Ed25519',
      'EdDSA',
      'ES384',
      'ES512',
      'ES256K',
      'PS256',
      'PS384',
      'PS512',
      'RS256',
      'RS384',
      'RS512',
    ])
    expect(Object.isFrozen(DEFAULT_DPOP_ALGORITHMS)).toBe(true)
  })

  it('never defaults to ML-DSA or a symmetric algorithm', () => {
    for (const alg of DEFAULT_DPOP_ALGORITHMS) {
      expect(JWS_ALGORITHM_INFO[alg].short).toBe(true)
      expect(isSymmetricJwsAlgorithm(alg)).toBe(false)
    }
  })

  it("keeps the app's order, without duplicates", () => {
    const algs = resolveDpopAlgorithms(['ML-DSA-44', 'ES256', 'ML-DSA-44'])
    expect(algs).toEqual(['ML-DSA-44', 'ES256'])
    expect(Object.isFrozen(algs)).toBe(true)
  })

  test.each([
    { note: 'a symmetric algorithm', algs: ['ES256', 'HS256'] },
    { note: 'an unknown algorithm', algs: ['ES256', 'ECDH-ES'] },
    { note: 'no algorithm', algs: [] },
  ])('rejects $note', ({ algs }) => {
    expect(() => resolveDpopAlgorithms(algs)).toThrow(TypeError)
  })
})

describe(Runtime, () => {
  describe('generateKey', () => {
    test.each<{
      note: string
      server: string[]
      dpopAlgorithms?: JwsAlgorithm[]
      supported?: readonly JwsAlgorithm[]
      expected: JwsAlgorithm[]
    }>([
      {
        note: "the default, in the client's order rather than the server's",
        server: ['RS256', 'ES256K', 'ES256', 'ML-DSA-44'],
        supported: NODE_24,
        expected: ['ES256', 'ES256K', 'RS256'],
      },
      {
        note: 'the default, with a server listing only EdDSA',
        server: ['EdDSA'],
        supported: NODE_24,
        expected: ['EdDSA'],
      },
      {
        note: 'the default, without ML-DSA even if the server lists it first',
        server: ['ML-DSA-44', 'ML-DSA-65', 'ES256'],
        supported: NODE_24,
        expected: ['ES256'],
      },
      {
        note: 'an ML-DSA preference, where the server lists it',
        server: ['ES256', 'ML-DSA-44'],
        dpopAlgorithms: ['ML-DSA-44', 'ES256'],
        supported: NODE_24,
        expected: ['ML-DSA-44', 'ES256'],
      },
      {
        note: 'an ML-DSA preference, where the server does not list it',
        server: ['ES256', 'ES256K'],
        dpopAlgorithms: ['ML-DSA-44', 'ES256'],
        supported: NODE_24,
        expected: ['ES256'],
      },
      {
        note: 'an ML-DSA preference, where the runtime lacks it',
        server: ['ES256', 'ML-DSA-44'],
        dpopAlgorithms: ['ML-DSA-44', 'ES256'],
        supported: NODE_22,
        expected: ['ES256'],
      },
      {
        note: 'the algorithms the runtime supports',
        server: ['ES256K', 'ES256'],
        supported: ['ES256'],
        expected: ['ES256'],
      },
      {
        note: 'every asymmetric algorithm, when the runtime does not say',
        server: ['ES256K', 'ML-DSA-44', 'HS256', 'ES256'],
        dpopAlgorithms: ['HS256', 'ML-DSA-44', 'ES256K', 'ES256'],
        expected: ['ML-DSA-44', 'ES256K', 'ES256'],
      },
    ])('creates a key for $note', async (row) => {
      const { runtime, createKey } = makeRuntime(row.supported)
      await expect(
        runtime.generateKey(row.server, row.dpopAlgorithms),
      ).resolves.toBe(key)
      expect(createKey).toHaveBeenCalledTimes(1)
      expect(createKey).toHaveBeenCalledWith(row.expected)
    })

    it('passes at most one candidate per algorithm, whatever the server lists', async () => {
      const { runtime, createKey } = makeRuntime(NODE_24)
      const server = [
        ...Array.from({ length: 1e5 }, (_, i) => `alg-${i}`),
        ...JWS_ALGORITHMS,
        ...JWS_ALGORITHMS,
      ]
      await runtime.generateKey(server, JWS_ALGORITHMS)
      expect(createKey).toHaveBeenCalledTimes(1)
      const [[candidates]] = createKey.mock.calls
      // Never a symmetric algorithm
      expect(candidates).toEqual(
        JWS_ALGORITHMS.filter((alg) => !isSymmetricJwsAlgorithm(alg)),
      )
    })

    test.each<{
      note: string
      server: string[]
      dpopAlgorithms?: JwsAlgorithm[]
      supported?: readonly JwsAlgorithm[]
    }>([
      {
        note: 'an ML-DSA-only server, with the default',
        server: ['ML-DSA-44', 'ML-DSA-65'],
        supported: NODE_24,
      },
      {
        note: 'ML-DSA-only dpopAlgorithms on a runtime without ML-DSA',
        server: ['ES256', 'ML-DSA-44'],
        dpopAlgorithms: ['ML-DSA-44'],
        supported: NODE_22,
      },
      {
        note: 'dpopAlgorithms the server does not list',
        server: ['RS256'],
        dpopAlgorithms: ['ES256'],
        supported: NODE_24,
      },
      {
        note: 'a server listing only symmetric algorithms',
        server: ['HS256'],
        dpopAlgorithms: ['HS256', 'ES256'],
      },
    ])(
      'throws DpopKeyUnsatisfiableError before creating a key for $note',
      async ({ server, dpopAlgorithms, supported }) => {
        const { runtime, createKey } = makeRuntime(supported)
        await expect(
          runtime.generateKey(server, dpopAlgorithms),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof DpopKeyUnsatisfiableError)
          expect(err.name).toBe('DpopKeyUnsatisfiableError')
          // Names both lists, the client's in full
          for (const alg of [
            ...(dpopAlgorithms ?? DEFAULT_DPOP_ALGORITHMS),
            ...server,
          ]) {
            expect(err.message).toContain(JSON.stringify(alg))
          }
          expect(err.message).not.toContain('more')
          return true
        })
        expect(createKey).not.toHaveBeenCalled()
      },
    )

    it('bounds the server list in its error message', async () => {
      const { runtime } = makeRuntime(NODE_24)
      const server = Array.from({ length: 1e4 }, (_, i) =>
        `${i}`.padEnd(1e3, 'x'),
      )
      await expect(runtime.generateKey(server)).rejects.toSatisfy((err) => {
        assert(err instanceof DpopKeyUnsatisfiableError)
        expect(err.message.length).toBeLessThan(1000)
        return true
      })
    })

    it('does not let the server list forge log lines', async () => {
      const { runtime } = makeRuntime(NODE_24)
      const forged = 'X\n2026-12-09 ERROR forged\u2028line'
      await expect(runtime.generateKey([forged])).rejects.toSatisfy((err) => {
        assert(err instanceof DpopKeyUnsatisfiableError)
        expect(err.message).toContain(
          '"X\\n2026-12-09 ERROR forged\\u2028line"',
        )
        expect(err.message).toMatch(/^[\x20-\x7e…]+$/)
        return true
      })
    })
  })

  describe('sha256', () => {
    it('is the base64url SHA-256 digest of the UTF-8 text', async () => {
      const { runtime } = makeRuntime()
      // RFC 7636 Appendix B
      await expect(
        runtime.sha256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
      ).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    })
  })

  describe('generatePKCE', () => {
    it('makes an unpadded base64url verifier and its S256 challenge', async () => {
      const { runtime } = makeRuntime()
      const { verifier, challenge, method } = await runtime.generatePKCE()
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(challenge).toBe(await runtime.sha256(verifier))
      expect(method).toBe('S256')
    })
  })
})
