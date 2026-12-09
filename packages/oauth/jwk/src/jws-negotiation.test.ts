import { describe, expect, it, test } from 'vitest'
import { JWS_ALGORITHMS, type JwsAlgorithm } from './jws-algorithms.js'
import {
  JWS_ALGORITHM_PREFERENCES,
  type JwsAlgorithmSelection,
  type JwsKeyPurpose,
  createJwsAlgorithmComparator,
  negotiateJwsAlgorithm,
  sortJwsAlgorithms,
} from './jws-negotiation.js'

const CLASSICAL = [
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
]
const ML_DSA = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']
const HMAC = ['HS256', 'HS384', 'HS512']

// The effective orders, one row per purpose and "short"
const effectiveOrders: {
  note: string
  purpose: JwsKeyPurpose
  short?: 'prefer' | 'require'
  order: string[]
}[] = [
  {
    note: 'session',
    purpose: 'session',
    order: [...CLASSICAL, ...ML_DSA, ...HMAC],
  },
  {
    note: 'session, short: prefer',
    purpose: 'session',
    short: 'prefer',
    order: [...CLASSICAL, ...HMAC, ...ML_DSA],
  },
  {
    note: 'session, short: require',
    purpose: 'session',
    short: 'require',
    order: [...CLASSICAL, ...HMAC],
  },
  {
    note: 'long-term',
    purpose: 'long-term',
    order: [...ML_DSA, ...CLASSICAL, ...HMAC],
  },
  {
    note: 'long-term, short: prefer',
    purpose: 'long-term',
    short: 'prefer',
    order: [...CLASSICAL, ...HMAC, ...ML_DSA],
  },
  {
    note: 'long-term, short: require',
    purpose: 'long-term',
    short: 'require',
    order: [...CLASSICAL, ...HMAC],
  },
]

describe('JWS_ALGORITHM_PREFERENCES', () => {
  test.each(['session', 'long-term'] as const)('%s', (purpose) => {
    const table = JWS_ALGORITHM_PREFERENCES[purpose]
    expect([...table].sort()).toEqual([...JWS_ALGORITHMS].sort())
    expect(Object.isFrozen(table)).toBe(true)
  })

  it('is frozen', () => {
    expect(Object.isFrozen(JWS_ALGORITHM_PREFERENCES)).toBe(true)
  })
})

describe(sortJwsAlgorithms, () => {
  test.each(effectiveOrders)('$note', ({ purpose, short, order }) => {
    const reversed = [...JWS_ALGORITHMS].reverse()
    expect(sortJwsAlgorithms(reversed, purpose, { short })).toEqual(order)
  })

  it('drops unknown algorithms and duplicates', () => {
    expect(
      sortJwsAlgorithms(
        ['none', 'RS256', 'Ed448', 'ES256', 'RS256', 'es256'],
        'session',
      ),
    ).toEqual(['ES256', 'RS256'])
  })

  it('puts "prefer" first, in its order', () => {
    expect(
      sortJwsAlgorithms(['ES256', 'RS256', 'PS256'], 'session', {
        prefer: ['RS256', 'PS256'],
      }),
    ).toEqual(['RS256', 'PS256', 'ES256'])
  })

  it('never adds "prefer" entries', () => {
    expect(
      sortJwsAlgorithms(['ES256'], 'session', { prefer: ['RS256'] }),
    ).toEqual(['ES256'])
  })

  it('lets "prefer" win over short: prefer', () => {
    expect(
      sortJwsAlgorithms(['ES256', 'ML-DSA-44'], 'session', {
        prefer: ['ML-DSA-44', 'ES256'],
        short: 'prefer',
      }),
    ).toEqual(['ML-DSA-44', 'ES256'])
  })

  it('drops "prefer" entries under short: require', () => {
    expect(
      sortJwsAlgorithms(['ES256', 'ML-DSA-44'], 'session', {
        prefer: ['ML-DSA-44', 'ES256'],
        short: 'require',
      }),
    ).toEqual(['ES256'])
  })

  it('reads its input once', () => {
    let reads = 0
    function* algs() {
      for (let i = 0; i < 100_000; i++) {
        reads++
        yield i === 50_000 ? 'ES256' : `junk-${i}`
      }
    }
    expect(sortJwsAlgorithms(algs(), 'session')).toEqual(['ES256'])
    expect(reads).toBe(100_000)
  })
})

describe(createJwsAlgorithmComparator, () => {
  test.each(effectiveOrders)('$note', ({ purpose, short, order }) => {
    const sorted = [...JWS_ALGORITHMS]
      .reverse()
      .sort(createJwsAlgorithmComparator(purpose, { short }))
    // Never filters: under "require", orders as under "prefer"
    expect(sorted).toEqual(short === 'require' ? [...order, ...ML_DSA] : order)
  })

  it('puts unknown algorithms last, in input order', () => {
    expect(
      ['foo', 'ML-DSA-44', 'bar', 'ES256', 'baz'].sort(
        createJwsAlgorithmComparator('session'),
      ),
    ).toEqual(['ES256', 'ML-DSA-44', 'foo', 'bar', 'baz'])
  })

  it('puts "prefer" entries first, known or not', () => {
    expect(
      ['ES256', 'bar', 'RS256', 'foo'].sort(
        createJwsAlgorithmComparator('session', { prefer: ['foo', 'RS256'] }),
      ),
    ).toEqual(['foo', 'RS256', 'ES256', 'bar'])
  })

  it('lets "prefer" win over short: prefer', () => {
    expect(
      ['ES256', 'ML-DSA-44', 'ML-DSA-65'].sort(
        createJwsAlgorithmComparator('session', {
          prefer: ['ML-DSA-44', 'ES256'],
          short: 'prefer',
        }),
      ),
    ).toEqual(['ML-DSA-44', 'ES256', 'ML-DSA-65'])
  })
})

describe(negotiateJwsAlgorithm, () => {
  test.each(effectiveOrders)('$note', ({ purpose, short, order }) => {
    // Remove each winner in turn: the result follows the effective order
    const available = new Set<string>(JWS_ALGORITHMS)
    const accepted = [...JWS_ALGORITHMS]
    const results: string[] = []
    for (;;) {
      const alg = negotiateJwsAlgorithm({ purpose, short, available, accepted })
      if (alg === undefined) break
      results.push(alg)
      available.delete(alg)
    }
    expect(results).toEqual(order)
  })

  test.each<{
    note: string
    options: JwsAlgorithmSelection & {
      purpose: JwsKeyPurpose
      available: string[]
      accepted?: string[]
    }
    expected: JwsAlgorithm | undefined
  }>([
    {
      note: "our order, not the peer's",
      options: {
        purpose: 'session',
        available: [...JWS_ALGORITHMS],
        accepted: ['RS256', 'ES256K', 'ES256'],
      },
      expected: 'ES256',
    },
    {
      note: 'only what both sides list',
      options: {
        purpose: 'session',
        available: ['ES256', 'ES384'],
        accepted: ['ES384', 'ES512'],
      },
      expected: 'ES384',
    },
    {
      note: 'nothing in common',
      options: {
        purpose: 'session',
        available: ['ES256'],
        accepted: ['ES384'],
      },
      expected: undefined,
    },
    {
      note: 'an empty peer list',
      options: { purpose: 'session', available: ['ES256'], accepted: [] },
      expected: undefined,
    },
    {
      note: 'unknown algorithms',
      options: {
        purpose: 'session',
        available: ['none', 'Ed448', 'ES256'],
        accepted: ['none', 'Ed448'],
      },
      expected: undefined,
    },
    {
      note: '"prefer"',
      options: {
        purpose: 'session',
        available: [...JWS_ALGORITHMS],
        prefer: ['RS512', 'ES256'],
      },
      expected: 'RS512',
    },
    {
      note: '"prefer" with algorithms the peer does not accept',
      options: {
        purpose: 'session',
        available: [...JWS_ALGORITHMS],
        accepted: ['ES256', 'PS256'],
        prefer: ['RS512', 'PS256'],
      },
      expected: 'PS256',
    },
    {
      note: '"prefer" over short: prefer',
      options: {
        purpose: 'long-term',
        available: ['ML-DSA-44', 'ES256'],
        prefer: ['ML-DSA-44', 'ES256'],
        short: 'prefer',
      },
      expected: 'ML-DSA-44',
    },
    {
      note: 'short: require over "prefer"',
      options: {
        purpose: 'long-term',
        available: ['ML-DSA-44', 'ES256'],
        prefer: ['ML-DSA-44', 'ES256'],
        short: 'require',
      },
      expected: 'ES256',
    },
    {
      note: 'long-term, short: prefer',
      options: {
        purpose: 'long-term',
        available: ['ML-DSA-44', 'ES256'],
        short: 'prefer',
      },
      expected: 'ES256',
    },
    {
      note: 'long-term',
      options: { purpose: 'long-term', available: ['ES256', 'ML-DSA-44'] },
      expected: 'ML-DSA-44',
    },
    {
      note: 'short: require with a peer that only accepts ML-DSA',
      options: {
        purpose: 'session',
        available: ['ML-DSA-65'],
        accepted: ['ML-DSA-65'],
        short: 'require',
      },
      expected: undefined,
    },
    {
      note: 'short: prefer never filters',
      options: {
        purpose: 'session',
        available: ['ML-DSA-65'],
        accepted: ['ML-DSA-65'],
        short: 'prefer',
      },
      expected: 'ML-DSA-65',
    },
    {
      note: 'HMAC only, long-term',
      options: { purpose: 'long-term', available: ['HS512', 'HS256'] },
      expected: 'HS256',
    },
    {
      note: 'HMAC only, short: require',
      options: {
        purpose: 'long-term',
        available: ['HS256', 'ML-DSA-44'],
        short: 'require',
      },
      expected: 'HS256',
    },
    // RFC 9864: "Ed25519" only to a peer that lists it
    {
      note: 'Ed25519 or EdDSA, without a peer list',
      options: { purpose: 'session', available: ['Ed25519', 'EdDSA'] },
      expected: 'EdDSA',
    },
    {
      note: 'Ed25519 or EdDSA, long-term, without a peer list',
      options: { purpose: 'long-term', available: ['Ed25519', 'EdDSA'] },
      expected: 'EdDSA',
    },
    {
      note: 'Ed25519 or EdDSA, to a peer that only lists EdDSA',
      options: {
        purpose: 'session',
        available: ['Ed25519', 'EdDSA'],
        accepted: ['EdDSA'],
      },
      expected: 'EdDSA',
    },
    {
      note: 'Ed25519 or EdDSA, to a peer that lists both',
      options: {
        purpose: 'session',
        available: ['Ed25519', 'EdDSA'],
        accepted: ['EdDSA', 'Ed25519'],
      },
      expected: 'Ed25519',
    },
    {
      note: 'Ed25519 only, without a peer list',
      options: { purpose: 'session', available: ['Ed25519'] },
      expected: 'Ed25519',
    },
    {
      note: 'Ed25519 or EdDSA, preferring Ed25519',
      options: {
        purpose: 'session',
        available: ['Ed25519', 'EdDSA'],
        prefer: ['Ed25519'],
      },
      expected: 'Ed25519',
    },
  ])('$note', ({ options, expected }) => {
    expect(negotiateJwsAlgorithm(options)).toBe(expected)
  })

  it('walks the table, not the peer list', () => {
    let lookups = 0
    let reads = 0
    class CountingSet extends Set<string> {
      override has(value: string) {
        lookups++
        return super.has(value)
      }
    }
    const peerSet = new CountingSet()
    const peerList: string[] = []
    for (let i = 0; i < 100_000; i++) {
      peerSet.add(`junk-${i}`)
      peerList.push(`junk-${i}`)
    }
    peerSet.add('ML-DSA-87')
    peerList.push('ML-DSA-87')
    function* iterate(values: string[]) {
      for (const value of values) {
        reads++
        yield value
      }
    }

    // Two table passes at most: short algorithms first, then the others
    expect(
      negotiateJwsAlgorithm({
        purpose: 'session',
        available: JWS_ALGORITHMS,
        accepted: peerSet,
        short: 'prefer',
      }),
    ).toBe('ML-DSA-87')
    expect(lookups).toBeLessThanOrEqual(2 * JWS_ALGORITHMS.length)

    expect(
      negotiateJwsAlgorithm({
        purpose: 'session',
        available: JWS_ALGORITHMS,
        accepted: iterate(peerList),
      }),
    ).toBe('ML-DSA-87')
    expect(reads).toBe(peerList.length)
  })

  // A caller bug, never mistaken for bad input (TypeError)
  test.each([
    { note: 'an unknown purpose', options: { purpose: 'short-term' } },
    { note: 'an inherited purpose', options: { purpose: 'constructor' } },
    {
      note: 'an unknown "short"',
      options: { purpose: 'session', short: 'always' },
    },
  ])('rejects $note with a plain Error', ({ options }) => {
    const call = () =>
      negotiateJwsAlgorithm({
        available: JWS_ALGORITHMS,
        ...(options as { purpose: JwsKeyPurpose }),
      })
    expect(call).toThrow(Error)
    expect(call).not.toThrow(TypeError)
  })
})
