// The jose 6 differential corpus: tokens and verify options, each
// run through our verifiers and jose's. `same` rows give the outcome both
// produce; `diverge` rows give each side's, for the intended divergences. A
// change in either library fails a row.
import type { JWTVerifyOptions } from 'jose'
import type {
  JoseErrorCode,
  Jwk,
  JwsAlgorithm,
  JwtClaimErrorReason,
  VerifyOptions,
} from '@atproto/jwk'
import { generateRsaJwk, testJwk, toPublicJwk } from './_test-key.js'

/** The corpus clock: 2026-01-01T00:00:00Z, in seconds */
export const T = 1_767_225_600

export const ISSUER = 'https://issuer.example'
export const AUDIENCE = 'https://audience.example'

/** jose's codes, where they are not ours */
type JoseOnlyErrorCode = 'ERR_JWKS_MULTIPLE_MATCHING_KEYS' | 'ERR_JWKS_INVALID'

export type Outcome =
  | 'accept'
  /** A JoseError (ours) or JOSEError (jose); claim and reason for claim errors */
  | {
      code: JoseErrorCode | JoseOnlyErrorCode
      claim?: string
      reason?: JwtClaimErrorReason
    }
  /** Any other error, by name: a plain `Error`, a `TypeError`, a DOMException */
  | { name: string }

/**
 * Why the two verdicts differ: a rule we enforce and jose 6 does not (for
 * 'fractional nbf or iat in the current second', the reverse).
 */
export type Divergence =
  | 'non-canonical base64url'
  | 'short HMAC key'
  | 'duplicate member or BOM'
  | 'exp required and consistent'
  | 'NumericDate range or jti length'
  | 'null required claim'
  | 'claim or header type'
  | 'future iat'
  | 'header parameter policy'
  | 'bad verify option'
  | 'RSA key bounds'
  | 'JWK Set candidate cap'
  | 'no ES256K in jose'
  | 'fractional exp in its last second'
  | 'fractional nbf or iat in the current second'
  | 'private member in an embedded jwk'
  | 'compact JWS syntax'
  | 'embedded jwk bound to the header alg'
  | 'empty kid or jti'
  | 'embedded jwk key_ops'

export type Header = Record<string, unknown>

export type CorpusRow = {
  note: string
  /**
   * - key: the signer's own key verifies (ours: JwsKey.verifyJwt; jose:
   *   jwtVerify with the JWK)
   * - embedded: the header's "jwk" (ours: verifyJwtWithEmbeddedJwk; jose:
   *   EmbeddedJWK)
   * - jwks: a JWK Set (ours: verifyJwtWithJwks; jose: a local JWK Set, trying
   *   each key on ERR_JWKS_MULTIPLE_MATCHING_KEYS, as jose documents)
   *
   * Defaults to "key".
   */
  mode?: 'key' | 'embedded' | 'jwks'
  /** The algorithm the token is signed with. Defaults to ES256. */
  alg?: JwsAlgorithm
  /** The signing JWK (private, or an oct secret). Defaults to `testJwk(alg)`. */
  signer?: () => Jwk
  /**
   * Merged over `{ alg }`, plus, in embedded mode, the signer's public `jwk`
   * and, in jwks mode, `kid: 'k1'`. An `undefined` member is dropped.
   */
  header?: Header | ((jwk: Jwk) => Header)
  /** The header's JSON text, verbatim (duplicate members, BOM) */
  headerJson?: string
  /** Defaults to `{ exp: T + 60 }` */
  payload?: Record<string, unknown>
  /** The payload's JSON text, verbatim */
  payloadJson?: string
  /** Rewrites the encoded header and payload; the signature covers the result */
  encode?: (segments: readonly [string, string]) => readonly [string, string]
  /** Rewrites the signed token */
  tamper?: (token: string) => string
  /** In jwks mode, from the signer's public JWK. Defaults to it, with kid "k1". */
  jwks?: (jwk: Jwk) => { keys: unknown[] }
  /** The verification time, in seconds. Defaults to `T`. */
  at?: number
  /**
   * Ours, over `{ typ: null, audience: null }`. jose's are derived from them
   * (see {@link toJoseOptions}), unless {@link joseOptions} is set.
   */
  options?: Partial<VerifyOptions<string>>
  joseOptions?: JWTVerifyOptions
} & (
  { same: Outcome } | { divergence: Divergence; ours: Outcome; jose: Outcome }
)

const memo = <T>(fn: () => T): (() => T) => {
  let value: { v: T } | undefined
  return () => (value ??= { v: fn() }).v
}

const b64u = (value: string | Uint8Array) =>
  Buffer.from(value).toString('base64url')

/** Re-encodes a token's signature bytes (a token without 3 segments as is) */
export function withSignature(
  token: string,
  fn: (signature: Uint8Array) => Uint8Array,
): string {
  const segments = token.split('.')
  if (segments.length !== 3) return token
  const [h, p, s] = segments
  return `${h}.${p}.${b64u(fn(Buffer.from(s, 'base64url')))}`
}

/** Pads a base64url segment whose length is not a multiple of 4 */
function pad(segment: string): string {
  if (segment.length % 4 === 0) throw new Error('Nothing to pad')
  return segment + '='.repeat(4 - (segment.length % 4))
}

/** Rewrites a token's signature segment */
function withSignatureSegment(token: string, fn: (s: string) => string) {
  const i = token.lastIndexOf('.')
  return token.slice(0, i + 1) + fn(token.slice(i + 1))
}

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/**
 * Sets an unused trailing bit of a base64url segment whose length is not a
 * multiple of 4: it decodes to the same bytes, leniently.
 */
export function setTrailingBit(segment: string): string {
  if (segment.length % 4 === 0) throw new Error('No trailing bits')
  const last = ALPHABET.indexOf(segment.at(-1)!)
  return segment.slice(0, -1) + ALPHABET[last | 1]
}

/** The "x" member of an EC or OKP JWK */
const xOf = (jwk: Jwk) => (jwk as { x: string }).x

const ec384 = memo(() => testJwk('ES384'))
const rsaE3 = memo(() => generateRsaJwk(2048, 3))
const rsa4104 = memo(() => generateRsaJwk(4104))

const BOM = '\ufeff'

// A header and a payload whose encodings have trailing bits (their JSON
// length is not a multiple of 3)
const ODD_HEADER = { alg: 'ES256', ab: 1 }
const ODD_PAYLOAD = { exp: T + 60, ab: 1 }

const DPOP_PAYLOAD = {
  iat: T,
  jti: 'jti-1',
  htm: 'POST',
  htu: `${ISSUER}/token`,
}

const ALGS_JOSE_SUPPORTS = [
  'HS256',
  'HS384',
  'HS512',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'Ed25519',
  'EdDSA',
  'ML-DSA-44',
  'ML-DSA-65',
  'ML-DSA-87',
] as const satisfies readonly JwsAlgorithm[]

const JWS_INVALID = { code: 'ERR_JWS_INVALID' } as const
const JWT_INVALID = { code: 'ERR_JWT_INVALID' } as const
const SIGNATURE_FAILED = {
  code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
} as const
const ALG_NOT_ALLOWED = { code: 'ERR_JOSE_ALG_NOT_ALLOWED' } as const
const NOT_SUPPORTED = { code: 'ERR_JOSE_NOT_SUPPORTED' } as const
const NO_MATCHING_KEY = { code: 'ERR_JWKS_NO_MATCHING_KEY' } as const
const JWK_INVALID = { code: 'ERR_JWK_INVALID' } as const
const PLAIN_ERROR = { name: 'Error' } as const
const TYPE_ERROR = { name: 'TypeError' } as const

const expired = (claim: 'exp' | 'iat') =>
  ({ code: 'ERR_JWT_EXPIRED', claim, reason: 'check_failed' }) as const
const claimError = (claim: string, reason: JwtClaimErrorReason) =>
  ({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim, reason }) as const

export const corpus: readonly CorpusRow[] = [
  // ---- same: algorithms (ES256K: see 'no ES256K in jose')
  ...ALGS_JOSE_SUPPORTS.map((alg): CorpusRow => ({
    note: `${alg} token`,
    alg,
    same: 'accept',
  })),
  ...(['ES256', 'EdDSA', 'Ed25519', 'RS256', 'PS256', 'ML-DSA-44'] as const)
    .map((alg): CorpusRow[] => [
      {
        note: `${alg} token with its embedded JWK`,
        mode: 'embedded',
        alg,
        header: { typ: 'dpop+jwt' },
        payload: DPOP_PAYLOAD,
        options: { typ: 'dpop+jwt', maxTokenAge: 60 },
        same: 'accept',
      },
      {
        note: `${alg} token against a JWK Set`,
        mode: 'jwks',
        alg,
        same: 'accept',
      },
    ])
    .flat(),

  // ---- same: compact serialization and signatures
  {
    note: 'two segments',
    tamper: (t) => t.slice(0, t.lastIndexOf('.')),
    same: JWS_INVALID,
  },
  {
    note: 'four segments',
    tamper: (t) => `${t}.${t.split('.')[2]}`,
    same: JWS_INVALID,
  },
  {
    note: 'standard base64 alphabet in the header',
    header: { x: '>>>???' },
    encode: ([h, p]) => {
      if (!/[-_]/.test(h)) throw new Error('No "-" or "_" to replace')
      return [h.replace(/-/g, '+').replace(/_/g, '/'), p]
    },
    same: JWS_INVALID,
  },
  { note: 'header not JSON', headerJson: '{"alg":"ES256"', same: JWS_INVALID },
  { note: 'header a JSON array', headerJson: '["ES256"]', same: JWS_INVALID },
  { note: 'header without alg', headerJson: '{}', same: JWS_INVALID },
  { note: 'empty alg', header: { alg: '' }, same: JWS_INVALID },
  { note: 'non-string alg', header: { alg: 256 }, same: JWS_INVALID },
  {
    note: 'header not UTF-8',
    encode: ([, p]) => [b64u(new Uint8Array([0x7b, 0xff, 0x7d])), p],
    same: JWS_INVALID,
  },
  { note: 'payload not JSON', payloadJson: '{"exp":', same: JWT_INVALID },
  { note: 'payload a JSON array', payloadJson: '[]', same: JWT_INVALID },
  { note: 'payload null', payloadJson: 'null', same: JWT_INVALID },
  {
    note: 'payload not UTF-8',
    encode: ([h]) => [h, b64u(new Uint8Array([0x7b, 0xc3, 0x28, 0x7d]))],
    same: JWT_INVALID,
  },
  {
    note: 'altered signature',
    tamper: (t) => withSignature(t, (s) => s.map((b, i) => (i ? b : b ^ 1))),
    same: SIGNATURE_FAILED,
  },
  ...(['ES256', 'HS256', 'RS256', 'EdDSA'] as const).flatMap(
    (alg): CorpusRow[] => [
      {
        note: `${alg} signature one byte short`,
        alg,
        tamper: (t) => withSignature(t, (s) => s.subarray(1)),
        same: SIGNATURE_FAILED,
      },
      {
        note: `${alg} signature one byte long`,
        alg,
        tamper: (t) =>
          withSignature(t, (s) => Buffer.concat([s, s.subarray(0, 1)])),
        same: SIGNATURE_FAILED,
      },
    ],
  ),
  {
    note: 'signature of another key',
    signer: () => testJwk('ES256', 1),
    jwks: () => ({ keys: [{ ...toPublicJwk(testJwk('ES256')), kid: 'k1' }] }),
    mode: 'jwks',
    same: SIGNATURE_FAILED,
  },

  // ---- same: header policy
  {
    note: 'alg not in the allowlist',
    options: { algorithms: ['ES384'] },
    same: ALG_NOT_ALLOWED,
  },
  {
    note: '"none" with an allowlist',
    header: { alg: 'none' },
    options: { algorithms: ['ES256'] },
    same: ALG_NOT_ALLOWED,
  },
  {
    note: '"none" without an allowlist',
    header: { alg: 'none' },
    same: NOT_SUPPORTED,
  },
  { note: 'unregistered alg', header: { alg: 'ES999' }, same: NOT_SUPPORTED },
  {
    note: 'unrecognized crit extension',
    header: { crit: ['x'], x: 1 },
    same: NOT_SUPPORTED,
  },
  {
    note: 'recognized crit extension',
    header: { crit: ['x'], x: 1 },
    options: { crit: ['x'] },
    same: 'accept',
  },
  {
    note: 'recognized crit extension missing',
    header: { crit: ['x'] },
    options: { crit: ['x'] },
    same: JWS_INVALID,
  },
  { note: 'empty crit', header: { crit: [] }, same: JWS_INVALID },
  { note: 'crit not an array', header: { crit: 'x', x: 1 }, same: JWS_INVALID },
  { note: 'cty other than JWT', header: { cty: 'text/plain' }, same: 'accept' },
  {
    note: 'x5c, x5t and x5t#S256 are ignored',
    header: { x5c: ['AAAA'], x5t: 'AAAA', 'x5t#S256': 'AAAA' },
    same: 'accept',
  },

  // ---- same: typ (RFC 7515 §4.1.9 normalisation)
  {
    note: 'typ in another case',
    header: { typ: 'DPoP+JWT' },
    options: { typ: 'dpop+jwt' },
    same: 'accept',
  },
  {
    note: 'typ with the application/ prefix',
    header: { typ: 'application/dpop+jwt' },
    options: { typ: 'dpop+jwt' },
    same: 'accept',
  },
  {
    note: 'typ check with the application/ prefix',
    header: { typ: 'dpop+jwt' },
    options: { typ: 'application/DPoP+JWT' },
    same: 'accept',
  },
  {
    note: 'unexpected typ',
    header: { typ: 'at+jwt' },
    options: { typ: 'dpop+jwt' },
    same: claimError('typ', 'check_failed'),
  },
  {
    note: 'missing typ',
    options: { typ: 'dpop+jwt' },
    same: claimError('typ', 'check_failed'),
  },
  { note: 'untyped token, typ JWT', header: { typ: 'JWT' }, same: 'accept' },

  // ---- same: registered claims
  {
    note: 'issuer',
    payload: { exp: T + 60, iss: ISSUER },
    options: { issuer: [ISSUER, 'https://other.example'] },
    same: 'accept',
  },
  {
    note: 'unexpected iss',
    payload: { exp: T + 60, iss: 'https://other.example' },
    options: { issuer: ISSUER },
    same: claimError('iss', 'check_failed'),
  },
  {
    note: 'missing iss',
    options: { issuer: ISSUER },
    same: claimError('iss', 'missing'),
  },
  {
    note: 'unexpected sub',
    payload: { exp: T + 60, sub: 'did:plc:bob' },
    options: { subject: 'did:plc:alice' },
    same: claimError('sub', 'check_failed'),
  },
  {
    note: 'missing sub',
    options: { subject: 'did:plc:alice' },
    same: claimError('sub', 'missing'),
  },
  {
    note: 'aud array holding the audience',
    payload: { exp: T + 60, aud: ['https://other.example', AUDIENCE] },
    options: { audience: AUDIENCE },
    same: 'accept',
  },
  {
    note: 'audience list',
    payload: { exp: T + 60, aud: AUDIENCE },
    options: { audience: ['https://other.example', AUDIENCE] },
    same: 'accept',
  },
  {
    note: 'unexpected aud',
    payload: { exp: T + 60, aud: 'https://other.example' },
    options: { audience: AUDIENCE },
    same: claimError('aud', 'check_failed'),
  },
  {
    note: 'missing aud',
    options: { audience: AUDIENCE },
    same: claimError('aud', 'missing'),
  },
  {
    note: 'missing required claim',
    options: { requiredClaims: ['jti'] },
    same: claimError('jti', 'missing'),
  },
  {
    note: 'several missing claims report the issuer first',
    payload: {},
    options: { issuer: ISSUER, audience: AUDIENCE, requiredClaims: ['jti'] },
    same: claimError('iss', 'missing'),
  },
  {
    note: 'missing exp and required claims report the last required claim',
    payload: { iat: T },
    options: { requiredClaims: ['exp', 'lxm'] },
    same: claimError('lxm', 'missing'),
  },
  {
    note: 'missing exp, listed last in requiredClaims',
    payload: { iat: T },
    options: { requiredClaims: ['lxm', 'exp'] },
    same: claimError('exp', 'missing'),
  },

  // ---- same: time claims
  { note: 'expired', payload: { exp: T - 1 }, same: expired('exp') },
  { note: 'exp now', payload: { exp: T }, same: expired('exp') },
  {
    note: 'exp -0 (in range, expired)',
    payloadJson: '{"exp":-0}',
    same: expired('exp'),
  },
  {
    note: 'exp 253402300799.5 (in range)',
    payload: { exp: 253402300799.5 },
    same: 'accept',
  },
  {
    note: 'expired within clockTolerance',
    payload: { exp: T - 10 },
    options: { clockTolerance: 30 },
    same: 'accept',
  },
  {
    note: 'nbf in the future',
    payload: { exp: T + 60, nbf: T + 10 },
    same: claimError('nbf', 'check_failed'),
  },
  {
    note: 'nbf within clockTolerance',
    payload: { exp: T + 60, nbf: T + 10 },
    options: { clockTolerance: 30 },
    same: 'accept',
  },
  { note: 'nbf now', payload: { exp: T + 60, nbf: T }, same: 'accept' },
  {
    note: 'iat a string',
    payload: { exp: T + 60, iat: String(T) },
    same: claimError('iat', 'invalid'),
  },
  {
    note: 'exp a string',
    payload: { exp: String(T + 60) },
    same: claimError('exp', 'invalid'),
  },
  {
    note: 'exp null',
    payload: { exp: null },
    same: claimError('exp', 'invalid'),
  },
  {
    note: 'nbf null',
    payload: { exp: T + 60, nbf: null },
    same: claimError('nbf', 'invalid'),
  },
  {
    note: 'iat true',
    payload: { exp: T + 60, iat: true },
    same: claimError('iat', 'invalid'),
  },
  {
    note: 'several faults: iat before nbf',
    payload: { exp: 'x', nbf: 'y', iat: 'z' },
    same: claimError('iat', 'invalid'),
  },
  {
    note: 'several faults: nbf check before the exp type',
    payload: { exp: 'x', nbf: T + 100 },
    same: claimError('nbf', 'check_failed'),
  },
  {
    note: 'several faults: exp before maxTokenAge',
    payload: { exp: T - 1, iat: T - 100 },
    options: { maxTokenAge: 60 },
    same: expired('exp'),
  },
  {
    note: 'iat in the past, within maxTokenAge',
    payload: { exp: T + 60, iat: T - 60 },
    options: { maxTokenAge: 60 },
    same: 'accept',
  },
  {
    note: 'iat beyond maxTokenAge',
    payload: { exp: T + 60, iat: T - 61 },
    options: { maxTokenAge: 60 },
    same: expired('iat'),
  },
  {
    note: 'maxTokenAge without iat',
    payload: { exp: T + 60 },
    options: { maxTokenAge: 60 },
    same: claimError('iat', 'missing'),
  },
  {
    note: 'maxTokenAge without exp',
    payload: { iat: T },
    options: { maxTokenAge: 60 },
    same: 'accept',
  },
  {
    note: 'iat in the future with maxTokenAge',
    payload: { iat: T + 1 },
    options: { maxTokenAge: 60 },
    same: claimError('iat', 'check_failed'),
  },
  {
    note: 'iat in the future within the 60 s leeway',
    payload: { exp: T + 120, iat: T + 30 },
    same: 'accept',
  },

  // ---- same: embedded JWK (DPoP)
  {
    note: 'embedded: no jwk',
    mode: 'embedded',
    header: { jwk: undefined },
    same: JWS_INVALID,
  },
  {
    note: 'embedded: jwk not an object',
    mode: 'embedded',
    header: { jwk: 'jwk' },
    same: JWS_INVALID,
  },
  {
    note: 'embedded: private jwk',
    mode: 'embedded',
    header: () => ({ jwk: testJwk('ES256') }),
    same: JWS_INVALID,
  },
  {
    note: 'embedded: jwk with use "enc"',
    mode: 'embedded',
    header: (jwk) => ({ jwk: { ...jwk, use: 'enc' } }),
    same: JWS_INVALID,
  },
  {
    note: 'embedded: jwk of another alg',
    mode: 'embedded',
    header: (jwk) => ({ jwk: { ...jwk, alg: 'ES384' } }),
    same: JWS_INVALID,
  },
  {
    note: 'embedded: jwk of another key',
    mode: 'embedded',
    header: () => ({ jwk: toPublicJwk(testJwk('ES256', 1)) }),
    same: SIGNATURE_FAILED,
  },

  // ---- same: JWK Sets
  {
    note: 'JWK Set: no key with the kid',
    mode: 'jwks',
    header: { kid: 'k2' },
    same: NO_MATCHING_KEY,
  },
  {
    note: 'JWK Set: kid-less token, one key',
    mode: 'jwks',
    header: { kid: undefined },
    same: 'accept',
  },
  {
    note: 'JWK Set: only a key of another alg',
    mode: 'jwks',
    jwks: (jwk) => ({ keys: [{ ...jwk, kid: 'k1', alg: 'ES384' }] }),
    same: NO_MATCHING_KEY,
  },
  {
    note: 'JWK Set: only a key with use "enc"',
    mode: 'jwks',
    jwks: (jwk) => ({ keys: [{ ...jwk, kid: 'k1', use: 'enc' }] }),
    same: NO_MATCHING_KEY,
  },
  {
    note: 'JWK Set: only a key with key_ops ["sign"]',
    mode: 'jwks',
    jwks: (jwk) => ({ keys: [{ ...jwk, kid: 'k1', key_ops: ['sign'] }] }),
    same: NO_MATCHING_KEY,
  },
  {
    note: 'JWK Set: duplicate kids',
    mode: 'jwks',
    jwks: (jwk) => ({
      keys: [
        { ...toPublicJwk(testJwk('ES256', 1)), kid: 'k1' },
        { ...jwk, kid: 'k1' },
      ],
    }),
    same: 'accept',
  },
  {
    note: 'JWK Set: kid-less token, the signer among 4 keys',
    mode: 'jwks',
    header: { kid: undefined },
    jwks: (jwk) => ({
      keys: [1, 2, 3].map((i) => toPublicJwk(testJwk('ES256', i))).concat(jwk),
    }),
    same: 'accept',
  },

  // ---- non-canonical base64url (RFC 7515 §2, RFC 4648 §3.5)
  {
    note: 'padded header',
    header: ODD_HEADER,
    encode: ([h, p]) => [pad(h), p],
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'padded payload',
    payload: ODD_PAYLOAD,
    encode: ([h, p]) => [h, pad(p)],
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'padded signature',
    tamper: (t) => withSignatureSegment(t, pad),
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'whitespace in the header',
    encode: ([h, p]) => [`${h.slice(0, 4)} ${h.slice(4)}`, p],
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'non-zero trailing bits in the header',
    header: ODD_HEADER,
    encode: ([h, p]) => [setTrailingBit(h), p],
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'non-zero trailing bits in the payload',
    payload: ODD_PAYLOAD,
    encode: ([h, p]) => [h, setTrailingBit(p)],
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'non-zero trailing bits in the signature',
    tamper: (t) => withSignatureSegment(t, setTrailingBit),
    divergence: 'non-canonical base64url',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  ...(
    [
      ['non-zero trailing bits in', setTrailingBit],
      ['padding in', pad],
    ] as const
  ).flatMap(([what, rewrite]): CorpusRow[] => [
    {
      note: `embedded: ${what} the jwk "x"`,
      mode: 'embedded',
      header: (jwk) => ({ jwk: { ...jwk, x: rewrite(xOf(jwk)) } }),
      divergence: 'non-canonical base64url',
      ours: JWS_INVALID,
      jose: 'accept',
    },
    {
      note: `JWK Set: ${what} the entry's "x"`,
      mode: 'jwks',
      jwks: (jwk) => ({
        keys: [{ ...jwk, kid: 'k1', x: rewrite(xOf(jwk)) }],
      }),
      divergence: 'non-canonical base64url',
      ours: JWS_INVALID,
      jose: 'accept',
    },
  ]),

  // ---- HMAC keys shorter than the hash (RFC 7518 §3.2)
  {
    note: '1-byte HMAC key',
    alg: 'HS256',
    signer: () => ({ kty: 'oct', k: 'AQ' }),
    divergence: 'short HMAC key',
    ours: JWK_INVALID,
    jose: 'accept',
  },
  {
    note: '31-byte HMAC key',
    alg: 'HS256',
    signer: memo(() => ({ kty: 'oct', k: b64u(new Uint8Array(31).fill(7)) })),
    divergence: 'short HMAC key',
    ours: JWK_INVALID,
    jose: 'accept',
  },
  {
    note: 'HS384 with a 32-byte key',
    alg: 'HS384',
    signer: () => testJwk('HS256'),
    divergence: 'short HMAC key',
    ours: ALG_NOT_ALLOWED,
    jose: 'accept',
  },

  // ---- duplicate members (RFC 7515 §4), BOM (RFC 8259 §8.1)
  {
    note: 'duplicate header member',
    headerJson: '{"alg":"ES256","typ":"x","typ":"JWT"}',
    divergence: 'duplicate member or BOM',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'duplicate exp',
    payloadJson: `{"exp":${T - 100},"exp":${T + 60}}`,
    divergence: 'duplicate member or BOM',
    ours: JWT_INVALID,
    jose: 'accept',
  },
  {
    note: 'duplicate member in a nested object',
    payloadJson: `{"exp":${T + 60},"cnf":{"jkt":"a","jkt":"b"}}`,
    divergence: 'duplicate member or BOM',
    ours: JWT_INVALID,
    jose: 'accept',
  },
  {
    note: 'BOM before the header',
    headerJson: `${BOM}{"alg":"ES256"}`,
    divergence: 'duplicate member or BOM',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'BOM before the payload',
    payloadJson: `${BOM}{"exp":${T + 60}}`,
    divergence: 'duplicate member or BOM',
    ours: JWT_INVALID,
    jose: 'accept',
  },

  // ---- exp required, consistency, maxLifetime
  {
    note: 'no exp',
    payload: { iat: T },
    divergence: 'exp required and consistent',
    ours: claimError('exp', 'missing'),
    jose: 'accept',
  },
  {
    note: 'iat after exp',
    payload: { iat: T + 30, exp: T + 20 },
    divergence: 'exp required and consistent',
    ours: claimError('iat', 'check_failed'),
    jose: 'accept',
  },
  {
    note: 'nbf after exp',
    payload: { nbf: T + 5, exp: T - 10 },
    options: { clockTolerance: 60 },
    divergence: 'exp required and consistent',
    ours: claimError('nbf', 'check_failed'),
    jose: 'accept',
  },
  {
    note: 'maxLifetime exceeded',
    payload: { iat: T, exp: T + 120 },
    options: { maxLifetime: 60 },
    divergence: 'exp required and consistent',
    ours: claimError('exp', 'check_failed'),
    jose: 'accept',
  },

  // ---- NumericDate range, jti length
  {
    note: 'exp 253402300800',
    payload: { exp: 253402300800 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('exp', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'exp 1e400',
    payloadJson: '{"exp":1e400}',
    divergence: 'NumericDate range or jti length',
    ours: claimError('exp', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'iat 253402300800 with maxTokenAge',
    payload: { exp: T + 60, iat: 253402300800 },
    options: { maxTokenAge: 60 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('iat', 'invalid'),
    jose: claimError('iat', 'check_failed'),
  },
  {
    note: 'iat -1',
    payload: { exp: T + 60, iat: -1 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('iat', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'nbf -1',
    payload: { exp: T + 60, nbf: -1 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('nbf', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'exp -1',
    payload: { exp: -1 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('exp', 'invalid'),
    jose: expired('exp'),
  },
  {
    note: 'exp -1e400',
    payloadJson: '{"exp":-1e400}',
    divergence: 'NumericDate range or jti length',
    ours: claimError('exp', 'invalid'),
    jose: expired('exp'),
  },
  {
    note: 'nbf 1e400',
    payloadJson: `{"exp":${T + 60},"nbf":1e400}`,
    divergence: 'NumericDate range or jti length',
    ours: claimError('nbf', 'invalid'),
    jose: claimError('nbf', 'check_failed'),
  },
  {
    note: 'iat 1e400 with maxTokenAge',
    payloadJson: `{"exp":${T + 60},"iat":1e400}`,
    options: { maxTokenAge: 60 },
    divergence: 'NumericDate range or jti length',
    ours: claimError('iat', 'invalid'),
    jose: claimError('iat', 'check_failed'),
  },
  {
    note: 'jti of 257 characters',
    payload: { exp: T + 60, jti: 'j'.repeat(257) },
    divergence: 'NumericDate range or jti length',
    ours: claimError('jti', 'invalid'),
    jose: 'accept',
  },

  // ---- requiredClaims and null
  {
    note: 'required claim null',
    payload: { exp: T + 60, jti: null },
    options: { requiredClaims: ['jti'] },
    divergence: 'null required claim',
    ours: claimError('jti', 'missing'),
    jose: 'accept',
  },

  // ---- registered claim and header types
  {
    note: 'iss a number',
    payload: { exp: T + 60, iss: 123 },
    divergence: 'claim or header type',
    ours: claimError('iss', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'iss a number, with an issuer check',
    payload: { exp: T + 60, iss: 123 },
    options: { issuer: ISSUER },
    divergence: 'claim or header type',
    ours: claimError('iss', 'invalid'),
    jose: claimError('iss', 'check_failed'),
  },
  {
    note: 'sub a number',
    payload: { exp: T + 60, sub: 123 },
    divergence: 'claim or header type',
    ours: claimError('sub', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'jti a number',
    payload: { exp: T + 60, jti: 123 },
    divergence: 'claim or header type',
    ours: claimError('jti', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'aud holding a number',
    payload: { exp: T + 60, aud: [AUDIENCE, 1] },
    options: { audience: AUDIENCE },
    divergence: 'claim or header type',
    ours: claimError('aud', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'kid a number',
    header: { kid: 123 },
    divergence: 'claim or header type',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'typ a number',
    header: { typ: 123 },
    divergence: 'claim or header type',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'empty aud array',
    payload: { exp: T + 60, aud: [] },
    divergence: 'claim or header type',
    ours: claimError('aud', 'invalid'),
    jose: 'accept',
  },
  {
    note: 'empty kid',
    header: { kid: '' },
    divergence: 'empty kid or jti',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'empty jti',
    payload: { exp: T + 60, jti: '' },
    divergence: 'empty kid or jti',
    ours: claimError('jti', 'invalid'),
    jose: 'accept',
  },

  // ---- future iat without maxTokenAge
  {
    note: 'iat beyond the 60 s leeway',
    payload: { exp: T + 120, iat: T + 61 },
    divergence: 'future iat',
    ours: claimError('iat', 'check_failed'),
    jose: 'accept',
  },

  // ---- header parameters
  {
    note: 'crit b64',
    header: { crit: ['b64'], b64: true },
    divergence: 'header parameter policy',
    ours: NOT_SUPPORTED,
    jose: 'accept',
  },
  {
    note: 'crit b64, unencoded payload',
    header: { crit: ['b64'], b64: false },
    divergence: 'header parameter policy',
    ours: NOT_SUPPORTED,
    jose: JWT_INVALID,
  },
  {
    note: 'cty JWT',
    header: { cty: 'JWT' },
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'cty application/jwt',
    header: { cty: 'application/JWT' },
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'jku',
    header: { jku: 'https://keys.example/jwks.json' },
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'x5u',
    header: { x5u: 'https://keys.example/cert.pem' },
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'jwk outside embedded mode',
    header: (jwk) => ({ jwk }),
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'duplicate recognized crit extension',
    header: { crit: ['x', 'x'], x: 1 },
    options: { crit: ['x'] },
    divergence: 'header parameter policy',
    ours: JWS_INVALID,
    jose: 'accept',
  },

  // ---- bad options
  {
    note: 'clockTolerance Infinity',
    options: { clockTolerance: Infinity },
    divergence: 'bad verify option',
    ours: PLAIN_ERROR,
    jose: TYPE_ERROR,
  },
  {
    note: 'currentDate with a non-finite time',
    options: { currentDate: new Date(NaN) },
    divergence: 'bad verify option',
    ours: PLAIN_ERROR,
    jose: TYPE_ERROR,
  },
  {
    note: 'fractional clockTolerance',
    options: { clockTolerance: 1.5 },
    divergence: 'bad verify option',
    ours: PLAIN_ERROR,
    jose: 'accept',
  },
  {
    note: 'fractional maxTokenAge',
    payload: { exp: T + 60, iat: T },
    options: { maxTokenAge: 1.5 },
    divergence: 'bad verify option',
    ours: PLAIN_ERROR,
    jose: 'accept',
  },

  // ---- RSA bounds
  {
    note: 'RSA e = 3',
    alg: 'RS256',
    signer: rsaE3,
    divergence: 'RSA key bounds',
    ours: JWK_INVALID,
    jose: 'accept',
  },
  {
    note: 'embedded: RSA e = 3',
    mode: 'embedded',
    alg: 'RS256',
    signer: rsaE3,
    divergence: 'RSA key bounds',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: 'RSA 4104 bits',
    alg: 'RS256',
    signer: rsa4104,
    divergence: 'RSA key bounds',
    ours: JWK_INVALID,
    jose: 'accept',
  },

  // ---- candidate cap
  {
    note: 'JWK Set: kid-less token, the signer after 4 other keys',
    mode: 'jwks',
    header: { kid: undefined },
    jwks: (jwk) => ({
      keys: [1, 2, 3, 4]
        .map((i) => toPublicJwk(testJwk('ES256', i)))
        .concat(jwk),
    }),
    divergence: 'JWK Set candidate cap',
    ours: SIGNATURE_FAILED,
    jose: 'accept',
  },

  // ---- ES256K (jose 6 has none)
  {
    note: 'ES256K token',
    alg: 'ES256K',
    divergence: 'no ES256K in jose',
    ours: 'accept',
    jose: NOT_SUPPORTED,
  },

  // ---- fractional exp in its last partial second
  {
    note: 'fractional exp, last partial second',
    payload: { exp: T + 0.5 },
    at: T + 0.2,
    divergence: 'fractional exp in its last second',
    ours: expired('exp'),
    jose: 'accept',
  },
  {
    note: 'fractional exp, last partial second, with clockTolerance',
    payload: { exp: T - 9.5 },
    at: T + 0.7,
    options: { clockTolerance: 10 },
    divergence: 'fractional exp in its last second',
    ours: expired('exp'),
    jose: 'accept',
  },

  // ---- fractional nbf/iat within the current second
  {
    note: 'fractional nbf, earlier in the current second',
    payload: { exp: T + 60, nbf: T + 0.5 },
    at: T + 0.7,
    divergence: 'fractional nbf or iat in the current second',
    ours: 'accept',
    jose: claimError('nbf', 'check_failed'),
  },
  {
    note: 'fractional iat with maxTokenAge, earlier in the current second',
    payload: { iat: T + 0.5 },
    at: T + 0.7,
    options: { maxTokenAge: 60 },
    divergence: 'fractional nbf or iat in the current second',
    ours: 'accept',
    jose: claimError('iat', 'check_failed'),
  },

  // ---- embedded jwk with a foreign private member
  ...(['k', 'p'] as const).map((member): CorpusRow => ({
    note: `embedded: EC jwk with "${member}"`,
    mode: 'embedded',
    header: (jwk) => ({ jwk: { ...jwk, [member]: 'AAAA' } }),
    divergence: 'private member in an embedded jwk',
    ours: JWS_INVALID,
    jose: 'accept',
  })),
  {
    note: 'embedded: EC jwk with "priv"',
    mode: 'embedded',
    header: (jwk) => ({ jwk: { ...jwk, priv: 'AAAA' } }),
    divergence: 'private member in an embedded jwk',
    ours: JWS_INVALID,
    jose: { name: 'SyntaxError' },
  },

  {
    note: 'token over 32 KiB',
    payload: { exp: T + 60, pad: 'x'.repeat(32 * 1024) },
    divergence: 'compact JWS syntax',
    ours: JWS_INVALID,
    jose: 'accept',
  },
  {
    note: '"none" with an empty signature',
    header: { alg: 'none' },
    tamper: (t) => t.slice(0, t.lastIndexOf('.') + 1),
    divergence: 'compact JWS syntax',
    ours: JWS_INVALID,
    jose: NOT_SUPPORTED,
  },
  {
    note: 'embedded: jwk of another curve',
    mode: 'embedded',
    header: () => ({ jwk: toPublicJwk(ec384()) }),
    divergence: 'embedded jwk bound to the header alg',
    ours: ALG_NOT_ALLOWED,
    jose: { name: 'DataError' },
  },
  {
    note: 'embedded: jwk with key_ops ["sign"]',
    mode: 'embedded',
    header: (jwk) => ({ jwk: { ...jwk, key_ops: ['sign'] } }),
    divergence: 'embedded jwk key_ops',
    ours: JWS_INVALID,
    jose: { name: 'SyntaxError' },
  },
]

/**
 * jose's options for ours, where jose has an equivalent: `typ: null` and
 * `audience: null` are no check, `{ sole }` any match. jose has no
 * `maxLifetime`, `ignoreExpiration`, `requireKid` or `maxLength`.
 */
export function toJoseOptions(
  options: VerifyOptions<string>,
): JWTVerifyOptions {
  const { typ, audience, crit, currentDate } = options

  if (typeof typ !== 'string' && typ !== null) {
    throw new Error('jose has no typ list')
  }
  if (typeof audience === 'function') {
    throw new Error('jose has no audience function')
  }

  return {
    currentDate,
    typ: typ ?? undefined,
    audience:
      audience === null
        ? undefined
        : typeof audience === 'object' && 'sole' in audience
          ? audience.sole
          : (audience as string | string[]),
    issuer: options.issuer as string | string[] | undefined,
    subject: options.subject,
    requiredClaims: options.requiredClaims as string[] | undefined,
    algorithms: options.algorithms as string[] | undefined,
    clockTolerance: options.clockTolerance,
    maxTokenAge: options.maxTokenAge,
    crit: crit && Object.fromEntries(crit.map((name) => [name, true])),
  }
}
