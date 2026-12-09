// Our verifiers against jose 6: the corpus rows, a seeded mutation
// property, and jose as the relying party of tokens our keys sign.
import { randomUUID } from 'node:crypto'
import {
  EmbeddedJWK,
  type JWK,
  type JWTVerifyOptions,
  calculateJwkThumbprint,
  createLocalJWKSet,
  errors,
  jwtVerify,
} from 'jose'
import { assert, describe, expect, it, test } from 'vitest'
import {
  JoseError,
  type Jwk,
  type Jwks,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  type JwsKey,
  JwtClaimError,
  type JwtClaimErrorReason,
  type KeyUsage,
  Keyset,
  type VerifyOptions,
  verifyJwtWithEmbeddedJwk,
  verifyJwtWithJwks,
} from '@atproto/jwk'
import {
  AUDIENCE,
  type CorpusRow,
  type Header,
  ISSUER,
  type Outcome,
  T,
  corpus,
  setTrailingBit,
  toJoseOptions,
  withSignature,
} from './_corpus.js'
import {
  TEST_ALGORITHMS,
  TestKey,
  generateTestJwk,
  signWithJwk,
  testJwk,
  testPlatform,
  toPublicJwk,
} from './_test-key.js'

type Mode = NonNullable<CorpusRow['mode']>

type PreparedCase = {
  mode: Mode
  alg: JwsAlgorithm
  signer: Jwk
  token: string
  jwks: { keys: unknown[] }
  options: VerifyOptions<string>
  jose: JWTVerifyOptions
}

type Run = { outcome: Outcome; result?: VerifyResultLike }
type VerifyResultLike = { payload: unknown; protectedHeader?: unknown }

const b64u = (value: string | Uint8Array) =>
  Buffer.from(value).toString('base64url')

function prepare(row: CorpusRow): PreparedCase {
  const mode = row.mode ?? 'key'
  const alg = row.alg ?? 'ES256'
  const signer = row.signer?.() ?? testJwk(alg)
  const publicJwk = toPublicJwk(signer)

  const header: Header = {
    alg,
    ...(mode === 'embedded' && { jwk: publicJwk }),
    ...(mode === 'jwks' && { kid: 'k1' }),
    ...(typeof row.header === 'function' ? row.header(publicJwk) : row.header),
  }

  let segments = [
    b64u(row.headerJson ?? JSON.stringify(header)),
    b64u(row.payloadJson ?? JSON.stringify(row.payload ?? { exp: T + 60 })),
  ] as const
  if (row.encode) segments = row.encode(segments)
  const signingInput = Buffer.from(segments.join('.'), 'latin1')
  let token = `${segments.join('.')}.${b64u(signWithJwk(alg, signer, signingInput))}`
  if (row.tamper) token = row.tamper(token)

  const currentDate = new Date(Math.round((row.at ?? T) * 1000))
  const options: VerifyOptions<string> = {
    typ: null,
    audience: null,
    currentDate,
    ...row.options,
  }

  return {
    mode,
    alg,
    signer,
    token,
    jwks: row.jwks?.(publicJwk) ?? { keys: [{ ...publicJwk, kid: 'k1' }] },
    options,
    jose: row.joseOptions
      ? { currentDate, ...row.joseOptions }
      : toJoseOptions(options),
  }
}

function verifyOurs(c: PreparedCase): Promise<VerifyResultLike> {
  const algorithms = c.options.algorithms ?? [c.alg]
  switch (c.mode) {
    case 'key':
      return new TestKey(toPublicJwk(c.signer)).verifyJwt(c.token, c.options)
    case 'embedded':
      return verifyJwtWithEmbeddedJwk(c.token, {
        ...c.options,
        algorithms,
        platform: testPlatform,
      })
    case 'jwks':
      return verifyJwtWithJwks(c.token, c.jwks as Jwks, {
        ...c.options,
        algorithms,
        platform: testPlatform,
      })
  }
}

function verifyJose(c: PreparedCase): Promise<VerifyResultLike> {
  switch (c.mode) {
    case 'key':
      return jwtVerify(c.token, toPublicJwk(c.signer) as JWK, c.jose)
    case 'embedded':
      return jwtVerify(c.token, EmbeddedJWK, c.jose)
    case 'jwks':
      return joseVerifyWithJwks(c.token, c.jwks, c.jose)
  }
}

/**
 * jose 6's `jwtVerify` rejects a token that several keys of a JWK Set match:
 * its documentation has the relying party try each of them, as here.
 */
async function joseVerifyWithJwks(
  token: string,
  jwks: { keys: unknown[] },
  options: JWTVerifyOptions,
) {
  try {
    return await jwtVerify(token, createLocalJWKSet(jwks as never), options)
  } catch (err) {
    if (!(err instanceof errors.JWKSMultipleMatchingKeys)) throw err
    for await (const key of err) {
      try {
        return await jwtVerify(token, key, options)
      } catch (innerErr) {
        if (innerErr instanceof errors.JWSSignatureVerificationFailed) continue
        throw innerErr
      }
    }
    throw new errors.JWSSignatureVerificationFailed()
  }
}

async function run(fn: () => Promise<VerifyResultLike>): Promise<Run> {
  try {
    return { outcome: 'accept', result: await fn() }
  } catch (err) {
    return { outcome: describeError(err) }
  }
}

function describeError(err: unknown): Exclude<Outcome, 'accept'> {
  if (err instanceof JwtClaimError) {
    return { code: err.code, claim: err.claim, reason: err.reason }
  }
  if (err instanceof JoseError) return { code: err.code }
  if (
    err instanceof errors.JWTClaimValidationFailed ||
    err instanceof errors.JWTExpired
  ) {
    return {
      code: err.code as 'ERR_JWT_CLAIM_VALIDATION_FAILED',
      claim: err.claim,
      reason: err.reason as JwtClaimErrorReason,
    }
  }
  if (err instanceof errors.JOSEError) {
    return { code: err.code as 'ERR_JWS_INVALID' }
  }
  return { name: (err as { name?: unknown })?.name as string }
}

function skipUnsupported(
  alg: JwsAlgorithm,
  skip: (c: boolean, note: string) => void,
) {
  skip(
    !TEST_ALGORITHMS.includes(alg),
    `${alg} is not supported by Node ${process.version}`,
  )
}

const sameRows = corpus.filter(
  (row): row is Extract<CorpusRow, { same: Outcome }> => 'same' in row,
)
const divergeRows = corpus.filter(
  (row): row is Extract<CorpusRow, { divergence: unknown }> =>
    'divergence' in row,
)

describe('corpus rows with the same outcome', () => {
  test.for(sameRows)('$note', { timeout: 30_000 }, async (row, { skip }) => {
    skipUnsupported(row.alg ?? 'ES256', skip)
    const c = prepare(row)
    const [ours, jose] = [
      await run(() => verifyOurs(c)),
      await run(() => verifyJose(c)),
    ]

    expect({ ours: ours.outcome, jose: jose.outcome }).toEqual({
      ours: row.same,
      jose: row.same,
    })
    if (row.same === 'accept') {
      expect(ours.result!.payload).toEqual(jose.result!.payload)
      expect(ours.result!.protectedHeader).toEqual(jose.result!.protectedHeader)
    }
  })
})

describe('corpus rows of the intended divergences', () => {
  test.for(divergeRows)(
    '$divergence: $note',
    { timeout: 30_000 },
    async (row, { skip }) => {
      skipUnsupported(row.alg ?? 'ES256', skip)
      const c = prepare(row)
      const [ours, jose] = [
        await run(() => verifyOurs(c)),
        await run(() => verifyJose(c)),
      ]

      expect({ ours: ours.outcome, jose: jose.outcome }).toEqual({
        ours: row.ours,
        jose: row.jose,
      })
    },
  )
})

// ---- mutation property

const SEED = 0x6a6f7365
const ITERATIONS = 5000

const LOOP_ALGS = [
  'ES256',
  'EdDSA',
  'Ed25519',
  'HS256',
  'RS256',
  'PS256',
] as const satisfies readonly JwsAlgorithm[]

const TYPS = [
  'JWT',
  'jwt',
  'at+jwt',
  'AT+JWT',
  'application/at+jwt',
  'dpop+jwt',
]

// Placeholders for JSON values JSON.stringify cannot write
const RAW_VALUES: Record<string, string> = {
  '\u0000-0': '-0',
  '\u00001e400': '1e400',
  '\u0000-1e400': '-1e400',
}

const WEIRD_CLAIM_VALUES: readonly unknown[] = [
  -1,
  0,
  '\u0000-0',
  '\u00001e400',
  '\u0000-1e400',
  253402300800,
  253402300799.5,
  1.5,
  T + 1e6,
  T - 1e6,
  String(T),
  null,
  true,
  [],
  {},
  '',
  'x'.repeat(300),
  ['x', 1],
  [AUDIENCE, AUDIENCE],
]

type Draft = {
  mode: Mode
  alg: (typeof LOOP_ALGS)[number]
  header: Header
  payload: Record<string, unknown>
  headerEdits: ((json: string) => string)[]
  payloadEdits: ((json: string) => string)[]
  encodes: ((
    segments: readonly [string, string],
  ) => readonly [string, string])[]
  tampers: ((token: string) => string)[]
  options: Partial<VerifyOptions<string>>
  at: number
}

type Rng = () => number

/** mulberry32 */
function createRng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <V>(rng: Rng, values: readonly V[]): V =>
  values[Math.floor(rng() * values.length)]

const MUTATIONS: ((rng: Rng, d: Draft) => void)[] = [
  (rng, d) => void (d.header.typ = pick(rng, [123, '', null, 'JWT', 'at+jwt'])),
  (rng, d) => void (d.header.kid = pick(rng, ['', 123, 'other', 'k1'])),
  (rng, d) =>
    void (d.header.cty = pick(rng, ['JWT', 'application/jwt', 'text/plain'])),
  (rng, d) =>
    Object.assign(
      d.header,
      pick<Header>(rng, [
        { crit: ['b64'], b64: true },
        { crit: ['b64'], b64: false },
        { crit: ['x'], x: 1 },
        { crit: ['x', 'x'], x: 1 },
        { crit: [] },
        { crit: 'x' },
        { b64: true },
      ]),
    ),
  (rng, d) => void (d.header[pick(rng, ['jku', 'x5u'])] = 'https://x.example'),
  (rng, d) => {
    if (d.mode === 'embedded') delete d.header.jwk
    else d.header.jwk = toPublicJwk(testJwk(d.alg))
  },
  (rng, d) =>
    void (d.header.alg = pick(rng, [
      'none',
      'HS256',
      'ES384',
      'RS256',
      'PS256',
      'EdDSA',
      'Ed25519',
      'ES256K',
      'XX',
    ])),
  (rng, d) => void (d.header.extra = pick(rng, WEIRD_CLAIM_VALUES)),
  (rng, d) =>
    d.headerEdits.push((json) =>
      json.replace(
        '{',
        pick(rng, ['{"alg":"none",', '{"typ":"x",', '{"kid":1,']),
      ),
    ),
  (rng, d) => d.headerEdits.push((json) => `\ufeff${json}`),
  (rng, d) => {
    const claim = pick(rng, ['exp', 'nbf', 'iat', 'iss', 'sub', 'aud', 'jti'])
    d.payload[claim] = pick(rng, WEIRD_CLAIM_VALUES)
  },
  (rng, d) => {
    delete d.payload[
      pick(rng, ['exp', 'nbf', 'iat', 'iss', 'sub', 'aud', 'jti'])
    ]
  },
  (rng, d) =>
    d.payloadEdits.push((json) =>
      json.replace(
        '{',
        pick(rng, ['{"exp":0,', `{"exp":${T + 60},`, '{"iss":1,']),
      ),
    ),
  (rng, d) =>
    d.payloadEdits.push((json) =>
      json.replace('{', '{"cnf":{"jkt":"a","jkt":"b"},'),
    ),
  (rng, d) => d.payloadEdits.push((json) => `\ufeff${json}`),
  (rng, d) => {
    const i = Math.floor(rng() * 2)
    d.encodes.push((s) => {
      const segments = [...s] as [string, string]
      const segment = segments[i]
      const k = Math.floor(rng() * 6)
      if (k === 0 && segment.length % 4) segments[i] = segment + '='
      else if (k === 1)
        segments[i] = `${segment.slice(0, 3)} ${segment.slice(3)}`
      else if (k === 2 && segment.length % 4)
        segments[i] = setTrailingBit(segment)
      else if (k === 3)
        segments[i] = segment.replace(/-/g, '+').replace(/_/g, '/')
      else if (k === 4) segments[i] = segment.slice(0, -1)
      else segments[i] = ''
      return segments
    })
  },
  (rng, d) =>
    d.tampers.push((token) => {
      const k = Math.floor(rng() * 6)
      if (k === 0) return withSignature(token, (s) => s.subarray(1))
      if (k === 1)
        return withSignature(token, (s) => s.map((b, i) => (i ? b : b ^ 0x80)))
      if (k === 2) return `${token}=`
      if (k === 3) return token.slice(0, token.lastIndexOf('.'))
      if (k === 4) return `${token}.`
      return token.slice(0, token.lastIndexOf('.') + 1)
    }),
]

/**
 * A token that mostly fits its options (so that about a third verify), then
 * 0 to 2 mutations. Time claims fall near the clock, where the integer and
 * fractional boundaries are, or anywhere within 90 s.
 */
function generateDraft(rng: Rng): Draft {
  const chance = (p: number) => rng() < p
  const frac = () => (chance(0.5) ? Math.floor(rng() * 1000) / 1000 : 0)
  const time = (from: number, to: number) =>
    T + from + Math.floor(rng() * (to - from + 1)) + frac()
  const pickTime = (
    ...ranges: [weight: number, from: number, to: number][]
  ) => {
    let r = rng() * ranges.reduce((sum, [weight]) => sum + weight, 0)
    for (const [weight, from, to] of ranges) {
      if ((r -= weight) < 0) return time(from, to)
    }
    return time(ranges[0][1], ranges[0][2])
  }

  const alg = pick(rng, LOOP_ALGS)
  const mode: Mode =
    alg === 'HS256' ? 'key' : pick(rng, ['key', 'key', 'embedded', 'jwks'])

  const options: Partial<VerifyOptions<string>> = { typ: null, audience: null }
  if (chance(0.5)) options.clockTolerance = pick(rng, [0, 1, 30])
  if (chance(0.3)) options.maxTokenAge = pick(rng, [10, 60])
  if (chance(0.1)) options.maxLifetime = 60
  if (chance(0.4)) options.issuer = pick(rng, [ISSUER, [ISSUER]])
  if (chance(0.2)) options.subject = 'did:plc:alice'
  if (chance(0.5)) {
    options.audience = pick(rng, [
      AUDIENCE,
      [AUDIENCE, 'https://x.example'],
      { sole: AUDIENCE },
    ])
  }
  if (chance(0.2)) options.requiredClaims = pick(rng, [['jti'], ['sub', 'jti']])
  if (chance(0.1)) options.requireKid = true
  if (chance(0.2)) {
    options.algorithms = pick<JwsAlgorithm[]>(rng, [
      [alg],
      ['ES384', alg],
      ['ES384'],
    ])
  }
  if (chance(0.1)) options.crit = ['x']

  const header: Header = { alg }
  if (mode === 'embedded') header.jwk = toPublicJwk(testJwk(alg))
  if (chance(0.6)) header.typ = pick(rng, TYPS)
  if (chance(options.requireKid ? 0.9 : 0.3)) header.kid = 'k1'
  const typ = header.typ as string | undefined
  options.typ = chance(0.2)
    ? pick(rng, [null, ...TYPS])
    : typ === undefined || /^(application\/)?jwt$/i.test(typ)
      ? null
      : typ

  // Boundaries: now, and the clock tolerance and maxTokenAge away from it
  const tol = options.clockTolerance ?? 0
  const age = options.maxTokenAge ?? 40
  const payload: Record<string, unknown> = {}
  if (chance(0.9)) {
    payload.exp = pickTime(
      [6, 1, 40],
      [3, -2, 2],
      [2, -tol - 2, -tol + 2],
      [1, -40, -1],
    )
  }
  if (chance(0.3)) {
    payload.nbf = pickTime(
      [6, -40, 0],
      [3, -1, 1],
      [2, tol - 2, tol + 2],
      [1, 1, 40],
    )
  }
  if (chance((options.maxTokenAge ?? options.maxLifetime) ? 0.9 : 0.6)) {
    payload.iat = pickTime(
      [6, -age, 0],
      [3, -1, 1],
      [2, -age - tol - 2, -age - tol + 2],
      [1, tol - 2, tol + 2],
      [1, 1, 90],
    )
  }
  if (options.issuer !== undefined ? chance(0.95) : chance(0.5)) {
    payload.iss = chance(0.9) ? ISSUER : 'https://other.example'
  }
  if (
    options.subject !== undefined || options.requiredClaims?.includes('sub')
      ? chance(0.95)
      : chance(0.3)
  ) {
    payload.sub = chance(0.9) ? 'did:plc:alice' : 'did:plc:bob'
  }
  if (options.audience !== null ? chance(0.95) : chance(0.5)) {
    payload.aud = chance(0.9)
      ? pick(rng, [AUDIENCE, [AUDIENCE]])
      : pick(rng, [
          ['https://other.example', AUDIENCE],
          'https://other.example',
        ])
  }
  if (options.requiredClaims ? chance(0.95) : chance(0.3)) payload.jti = 'jti-1'

  const draft: Draft = {
    mode,
    alg,
    header,
    payload,
    headerEdits: [],
    payloadEdits: [],
    encodes: [],
    tampers: [],
    options,
    at: T + Math.floor(rng() * 1000) / 1000,
  }
  const mutations = chance(0.4) ? 0 : 1 + Math.floor(rng() * 2)
  for (let n = 0; n < mutations; n++) pick(rng, MUTATIONS)(rng, draft)
  return draft
}

const toJson = (value: object, edits: ((json: string) => string)[]) =>
  edits.reduce(
    (json, edit) => edit(json),
    JSON.stringify(value).replace(
      /"\\u0000([^"]*)"/g,
      (match) => RAW_VALUES[JSON.parse(match)] ?? match,
    ),
  )

function draftToRow(d: Draft): CorpusRow {
  return {
    note: 'mutation',
    mode: d.mode,
    alg: d.alg,
    headerJson: toJson(d.header, d.headerEdits),
    payloadJson: toJson(d.payload, d.payloadEdits),
    encode: (s) => d.encodes.reduce((acc, encode) => encode(acc), s),
    tamper: (token) => d.tampers.reduce((acc, tamper) => tamper(acc), token),
    options: d.options,
    at: d.at,
    same: 'accept',
  }
}

/**
 * A fractional "nbf", or "iat" with `maxTokenAge`, from
 * earlier in the current second (`now + tol < v <= t + tol`), which we accept
 * and jose rejects. Read as jose reads the payload (last duplicate wins).
 */
function isWithinCurrentSecond(c: PreparedCase, payloadJson: string): boolean {
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(payloadJson.replace(/^\ufeff/, ''))
  } catch {
    return false
  }
  if (payload === null || typeof payload !== 'object') return false

  const t = c.options.currentDate!.getTime() / 1000
  const now = Math.floor(t)
  const tol = c.options.clockTolerance ?? 0
  const within = (v: unknown) =>
    typeof v === 'number' &&
    !Number.isInteger(v) &&
    now + tol < v &&
    v <= t + tol

  return (
    within(payload.nbf) ||
    (c.options.maxTokenAge !== undefined && within(payload.iat))
  )
}

describe('mutation property', () => {
  it(
    'every token we accept, jose 6 accepts (fractional nbf or iat in the current second excluded)',
    { timeout: 120_000 },
    async () => {
      const rng = createRng(SEED)
      let accepted = 0
      let excluded = 0

      for (let i = 0; i < ITERATIONS; i++) {
        const row = draftToRow(generateDraft(rng))
        const c = prepare(row)
        if (isWithinCurrentSecond(c, row.payloadJson!)) {
          excluded++
          continue
        }

        const ours = await run(() => verifyOurs(c))
        if (ours.outcome !== 'accept') continue
        accepted++

        const jose = await run(() => verifyJose(c))
        expect(
          jose.outcome,
          `case ${i}: ${JSON.stringify(row)} ${c.token}`,
        ).toBe('accept')
      }

      // The property is not vacuous
      const counts = JSON.stringify({ accepted, excluded })
      expect(accepted, counts).toBeGreaterThan(ITERATIONS / 10)
      expect(excluded, counts).toBeGreaterThan(0)
    },
  )
})

// ---- jose as the relying party

const CLIENT_ID = 'https://client.example/client-metadata.json'
const now = () => Math.floor(Date.now() / 1e3)

/** A fresh signing key, without "key_ops" */
const signingKey = (alg: JwsAlgorithm, kid?: string) =>
  new TestKey({ ...generateTestJwk(alg), ...(kid !== undefined && { kid }) })

describe('jose as relying party', () => {
  // @NOTE jose 6 imports a JWK through WebCrypto with its "key_ops" as the key
  // usages, and rejects "encrypt" or "wrapKey" for a signature key.
  describe('published keys', () => {
    test.for<{ note: string; alg: JwsAlgorithm; keyOps?: KeyUsage[] }>([
      { note: 'an ES256 key', alg: 'ES256' },
      { note: 'an RS256 key', alg: 'RS256' },
      { note: 'an EdDSA key', alg: 'EdDSA' },
      { note: 'an ML-DSA-44 key', alg: 'ML-DSA-44' },
      {
        note: 'an ES256 key with "key_ops" sign and decrypt',
        alg: 'ES256',
        keyOps: ['sign', 'decrypt'],
      },
    ])(
      '$note is imported by jose 6 from the published JWK Set',
      async ({ alg, keyOps }, { skip }) => {
        skipUnsupported(alg, skip)
        const keyset = new Keyset([
          new TestKey({
            ...generateTestJwk(alg),
            kid: 'key-1',
            ...(keyOps && { key_ops: keyOps }),
          }),
        ])
        const jwks = keyset.toJSON()
        expect(jwks.keys).toEqual([
          expect.objectContaining({ kid: 'key-1', key_ops: ['verify'] }),
        ])

        const key = keyset.get({ kid: 'key-1' })
        const jwt = await key.createJwt(
          { alg },
          { aud: ISSUER, exp: now() + 60 },
        )
        const { protectedHeader } = await jwtVerify(
          jwt,
          createLocalJWKSet(jwks),
          { audience: ISSUER },
        )
        expect(protectedHeader).toEqual({ alg, kid: 'key-1' })
      },
    )
  })

  describe('access tokens', () => {
    test.for([
      { note: 'HS256 secret', alg: 'HS256', expected: 'HS256' },
      { note: 'ES256 key', alg: 'ES256', expected: 'ES256' },
      { note: 'Ed25519 key without alg', alg: 'EdDSA', expected: 'EdDSA' },
      { note: 'RSA key without alg', alg: 'RS256', expected: 'PS256' },
    ] as const)(
      'signed by a keyset with an $note verify with jose',
      async ({ alg, expected }) => {
        const key = signingKey(alg)
        const keyset = new Keyset([key])

        const jwt = await keyset.createJwt(
          { typ: 'at+jwt' },
          async () => ({
            iss: ISSUER,
            sub: 'did:plc:alice',
            aud: AUDIENCE,
            iat: now(),
            exp: now() + 60,
          }),
          { short: 'require' },
        )

        const options = { typ: 'at+jwt', issuer: ISSUER, audience: AUDIENCE }
        const { protectedHeader, payload } = await jwtVerify(
          jwt,
          (key.publicJwk ?? key.jwk) as JWK,
          options,
        )
        expect(protectedHeader).toEqual({ alg: expected, typ: 'at+jwt' })
        expect(payload).toMatchObject({ iss: ISSUER, sub: 'did:plc:alice' })

        await expect(keyset.verifyJwt(jwt, options)).resolves.toMatchObject({
          protectedHeader,
          payload,
          key,
        })
      },
    )
  })

  describe('client assertions', () => {
    test.for([
      'ES256',
      'ES384',
      'RS256',
      'PS256',
      'EdDSA',
      'Ed25519',
      'ML-DSA-44',
    ] as const)(
      '%s assertions verify against the served and the inlined JWK Set',
      async (alg, { skip }) => {
        skipUnsupported(alg, skip)
        const keyset = new Keyset([signingKey(alg, 'key-1')])

        // Negotiate private_key_jwt, then sign the assertion
        const [key] = keyset.list({ alg: [alg], usage: 'sign' })
        const found = keyset.findPrivateKey({
          usage: 'sign',
          kid: key.kid,
          alg: [alg],
        })
        expect(found.alg).toBe(alg)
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

        // The client's JWK Set, as served or as inlined in its metadata
        const served = JSON.parse(JSON.stringify(keyset.publicJwks))
        for (const jwks of [served, keyset.toJSON()]) {
          const { protectedHeader } = await jwtVerify(
            jwt,
            createLocalJWKSet(jwks),
            { issuer: CLIENT_ID, audience: ISSUER },
          )
          expect(protectedHeader).toEqual({ alg, kid: 'key-1' })

          const ours = await verifyJwtWithJwks(jwt, jwks, {
            typ: null,
            audience: { sole: ISSUER },
            issuer: CLIENT_ID,
            requireKid: true,
            algorithms: [alg],
            platform: testPlatform,
          })
          expect(ours.protectedHeader).toEqual(protectedHeader)
        }
      },
    )
  })

  describe('DPoP proofs', () => {
    const proof = (key: JwsKey, alg: JwsAlgorithm) =>
      key.createJwt(
        { alg, typ: 'dpop+jwt', jwk: key.bareJwk },
        {
          iat: now(),
          jti: randomUUID(),
          htm: 'POST',
          htu: `${ISSUER}/oauth/token`,
        },
      )

    test.for(['ES256', 'EdDSA', 'Ed25519', 'RS256', 'ML-DSA-44'] as const)(
      '%s proofs verify with their embedded JWK, and thumbprints agree',
      async (alg, { skip }) => {
        skipUnsupported(alg, skip)
        const key = await testPlatform.generateKey([alg])
        expect(key.algorithms).toContain(alg)
        const jwt = await proof(key, alg)

        const { protectedHeader } = await jwtVerify(jwt, EmbeddedJWK, {
          typ: 'dpop+jwt',
        })
        assert(protectedHeader.jwk)
        expect(protectedHeader.jwk).toEqual(key.bareJwk)
        for (const member of ['d', 'p', 'q', 'priv']) {
          expect(protectedHeader.jwk).not.toHaveProperty(member)
        }

        const jkt = await key.deriveJwkThumbprint()
        expect(await calculateJwkThumbprint(protectedHeader.jwk)).toBe(jkt)

        const ours = await verifyJwtWithEmbeddedJwk(jwt, {
          typ: 'dpop+jwt',
          maxTokenAge: 60,
          algorithms: [alg],
          platform: testPlatform,
        })
        expect(ours.jkt).toBe(jkt)
      },
    )

    it('are made by keys restored from their stored private JWK', async () => {
      const key = await testPlatform.generateKey(['ES256'])
      const stored = JSON.parse(JSON.stringify(key.privateJwk))
      const restored = await testPlatform.importKey(stored)

      expect(restored.bareJwk).toEqual(key.bareJwk)
      const { protectedHeader } = await jwtVerify(
        await proof(restored, 'ES256'),
        EmbeddedJWK,
      )
      assert(protectedHeader.jwk)
      expect(await calculateJwkThumbprint(protectedHeader.jwk)).toBe(
        await key.deriveJwkThumbprint(),
      )
    })
  })

  describe('thumbprints', () => {
    const hashes: readonly JwsHashAlgorithm[] = ['sha256', 'sha384', 'sha512']
    const algs: readonly JwsAlgorithm[] = [
      'ES256',
      'ES384',
      'ES512',
      'ES256K',
      'EdDSA',
      'RS256',
      'HS256',
      'ML-DSA-44',
      'ML-DSA-65',
      'ML-DSA-87',
    ]

    test.for(
      algs.flatMap((alg) =>
        hashes.map((hash) => ({ note: `${alg} key, ${hash}`, alg, hash })),
      ),
    )('$note', async ({ alg, hash }, { skip }) => {
      skipUnsupported(alg, skip)
      // Members outside the thumbprint change nothing
      const key = new TestKey({
        ...toPublicJwk(testJwk(alg)),
        kid: 'kid',
        key_ops: ['verify'],
      })
      const jwk = (key.publicJwk ?? key.jwk) as JWK

      expect(await key.deriveJwkThumbprint(hash)).toBe(
        await calculateJwkThumbprint(jwk, hash),
      )
    })
  })
})
