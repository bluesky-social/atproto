import {
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
  isJwsAlgorithm,
} from './jws-algorithms.js'

/**
 * How long the KEY stays trusted (NIST IR 8547 §3.1.2), not how long one JWT
 * lives.
 *
 * - `session`: generated per session or flow, never published (DPoP keys)
 * - `long-term`: provisioned or published, trusted until rotated (client
 *   authentication, JAR, attestation and token signing keys)
 */
export type JwsKeyPurpose = 'session' | 'long-term'

/**
 * The algorithm preference order for each key purpose. ES256 comes first among
 * classical algorithms (atproto requires it, and every runtime has it), and
 * HMAC last, as it is never negotiated with a peer. Long-term keys prefer
 * ML-DSA, whose signatures do not fit in headers: see
 * {@link JwsAlgorithmSelection.short}.
 */
export const JWS_ALGORITHM_PREFERENCES: {
  readonly [P in JwsKeyPurpose]: readonly JwsAlgorithm[]
} = Object.freeze({
  session: Object.freeze([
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
    'ML-DSA-44',
    'ML-DSA-65',
    'ML-DSA-87',
    'HS256',
    'HS384',
    'HS512',
  ] as const),
  'long-term': Object.freeze([
    'ML-DSA-44',
    'ML-DSA-65',
    'ML-DSA-87',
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
    'HS256',
    'HS384',
    'HS512',
  ] as const),
})

/** Caller constraints on top of the purpose table. */
export type JwsAlgorithmSelection = {
  /**
   * The caller's order. Wins over `short: 'prefer'` and the purpose table.
   * Orders only, never filters.
   */
  prefer?: readonly string[]
  /**
   * For tokens carried in an HTTP header or in a URL, which share one
   * request-head budget:
   *
   * - `'prefer'`: known non-short algorithms sort after the short ones
   *   (stable), except those listed in `prefer`.
   * - `'require'`: {@link sortJwsAlgorithms}, {@link negotiateJwsAlgorithm}
   *   and key selection drop non-short algorithms, `prefer` entries included.
   *
   * Omitted: the purpose order alone (tokens in a body, a form or storage).
   */
  short?: 'prefer' | 'require'
}

/**
 * The known algorithms in comparator order: `prefer` entries first, then (when
 * `short` is set) short ones before the others, each group in `table` order.
 * Never filters.
 */
function rankAlgorithms(
  table: readonly JwsAlgorithm[],
  selection: JwsAlgorithmSelection | undefined,
): JwsAlgorithm[] {
  const ranked = new Set<JwsAlgorithm>()
  if (selection?.prefer) {
    for (const alg of selection.prefer) if (isJwsAlgorithm(alg)) ranked.add(alg)
  }
  if (shortOption(selection)) {
    for (const alg of table) if (JWS_ALGORITHM_INFO[alg].short) ranked.add(alg)
  }
  for (const alg of table) ranked.add(alg)
  return Array.from(ranked)
}

// RFC 9864 deprecates "EdDSA", but jose before 5.10 only verifies it
const EDDSA_FIRST_PREFERENCES: {
  readonly [P in JwsKeyPurpose]: readonly JwsAlgorithm[]
} = Object.freeze({
  session: swapEd25519(JWS_ALGORITHM_PREFERENCES.session),
  'long-term': swapEd25519(JWS_ALGORITHM_PREFERENCES['long-term']),
})

function swapEd25519(table: readonly JwsAlgorithm[]): readonly JwsAlgorithm[] {
  return Object.freeze(
    table.map((alg) =>
      alg === 'Ed25519' ? 'EdDSA' : alg === 'EdDSA' ? 'Ed25519' : alg,
    ),
  )
}

function preferencesFor(
  purpose: JwsKeyPurpose,
  eddsaFirst = false,
): readonly JwsAlgorithm[] {
  if (purpose !== 'session' && purpose !== 'long-term') {
    throw new Error('Invalid JWS key purpose')
  }
  return (eddsaFirst ? EDDSA_FIRST_PREFERENCES : JWS_ALGORITHM_PREFERENCES)[
    purpose
  ]
}

function shortOption(
  selection: JwsAlgorithmSelection | undefined,
): 'prefer' | 'require' | undefined {
  const short = selection?.short
  if (short != null && short !== 'prefer' && short !== 'require') {
    throw new Error('Invalid "short" JWS algorithm selection')
  }
  return short
}

/**
 * Compares algorithms for sorting: `prefer` entries first (in `prefer`
 * order), then the other known algorithms (short ones first when `short` is
 * set, each group in purpose-table order), then unknown algorithms, which
 * compare equal (a stable sort keeps their input order). Never filters: under
 * `short: 'require'` it orders as under `'prefer'`. Pure, no crypto.
 */
export function createJwsAlgorithmComparator(
  purpose: JwsKeyPurpose,
  selection?: JwsAlgorithmSelection,
): (a: string, b: string) => number {
  const ranks = new Map<string, number>()
  // Unlike the other functions, unknown "prefer" entries rank too
  for (const alg of selection?.prefer ?? []) {
    if (!ranks.has(alg)) ranks.set(alg, ranks.size)
  }
  for (const alg of rankAlgorithms(preferencesFor(purpose), selection)) {
    if (!ranks.has(alg)) ranks.set(alg, ranks.size)
  }
  const unknownRank = ranks.size
  return (a, b) => (ranks.get(a) ?? unknownRank) - (ranks.get(b) ?? unknownRank)
}

/**
 * The known algorithms of `algs`, deduplicated, minus the non-short ones under
 * `short: 'require'`, in {@link createJwsAlgorithmComparator} order. At most
 * one entry per known algorithm.
 */
export function sortJwsAlgorithms(
  algs: Iterable<string>,
  purpose: JwsKeyPurpose,
  selection?: JwsAlgorithmSelection,
): JwsAlgorithm[] {
  const included = knownAlgorithms(algs)
  const requireShort = shortOption(selection) === 'require'
  return rankAlgorithms(preferencesFor(purpose), selection).filter(
    (alg) =>
      included.has(alg) && (!requireShort || JWS_ALGORITHM_INFO[alg].short),
  )
}

/**
 * The first algorithm of `available ∩ accepted` in
 * {@link createJwsAlgorithmComparator} order, skipping non-short ones under
 * `short: 'require'`. Without `accepted` (self-verified tokens, or keyset
 * signing with no alg given), "EdDSA" ranks ahead of "Ed25519" in the purpose
 * table, so that an alg-less Ed25519 key uses the identifier every verifier
 * knows (RFC 9864), unless `prefer` says otherwise.
 *
 * Only the known algorithms (in `prefer` and the purpose table) are walked,
 * never the inputs: a `Set` is only looked up, and any other iterable is read
 * once into a set of known algorithms. The cost is bounded whatever the peer
 * advertises.
 *
 * @returns `undefined` if no algorithm is left (e.g. under `short: 'require'`
 * with a peer that only accepts ML-DSA)
 */
export function negotiateJwsAlgorithm(
  options: JwsAlgorithmSelection & {
    purpose: JwsKeyPurpose
    /** What this side can use: platform capability, or a key's algorithms */
    available: Iterable<string>
    /** What the peer accepts. Omit for self-verified tokens. */
    accepted?: Iterable<string>
  },
): JwsAlgorithm | undefined {
  const { purpose, available, accepted } = options
  const requireShort = shortOption(options) === 'require'

  const availableSet = toAlgorithmSet(available)
  const acceptedSet = accepted != null ? toAlgorithmSet(accepted) : undefined

  const table = preferencesFor(purpose, acceptedSet == null)
  for (const alg of rankAlgorithms(table, options)) {
    if (requireShort && !JWS_ALGORITHM_INFO[alg].short) continue
    if (!availableSet.has(alg)) continue
    if (acceptedSet != null && !acceptedSet.has(alg)) continue
    return alg
  }

  return undefined
}

/**
 * The known algorithms an iterable yields: it is read once, and at most
 * one entry per known algorithm is kept.
 */
function knownAlgorithms(algs: Iterable<string>): Set<JwsAlgorithm> {
  const known = new Set<JwsAlgorithm>()
  for (const alg of algs) if (isJwsAlgorithm(alg)) known.add(alg)
  return known
}

function toAlgorithmSet(algs: Iterable<string>): ReadonlySet<string> {
  return algs instanceof Set ? algs : knownAlgorithms(algs)
}
