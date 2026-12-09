import { assert, describe, expect, expectTypeOf, it, test } from 'vitest'
import { compactJws, thrown } from './_jws-fixtures.test.js'
import {
  JoseError,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsUnsupportedError,
  JwtClaimError,
  JwtExpiredError,
  JwtInvalidError,
} from './errors.js'
import { type JwsHeader, parseCompactJws } from './jws.js'
import {
  type JwtClaimsSet,
  type VerifyOptions,
  checkVerifyOptions,
  parseJwtForVerification,
  validateJwtClaims,
  validateJwtHeader,
  verifyJwtPayload,
} from './jwt-verify.js'

const NOW = 1796774400 // 2026-12-09T00:00:00Z
const atMs = (ms: number) => new Date(ms)
const at = (seconds: number) => atMs(seconds * 1000)

const untyped = { alg: 'ES256' } as const

type Options = Partial<VerifyOptions<string>>

function validate(
  payload: Record<string, unknown>,
  options: Options = {},
  header: JwsHeader = untyped,
) {
  return validateJwtClaims(header, payload, {
    typ: null,
    audience: null,
    currentDate: at(NOW),
    ...options,
  })
}

/** Validates a payload given as JSON text, for values JSON.stringify cannot write */
function validateJson(json: string, options: Options = {}) {
  const jws = parseCompactJws(compactJws(untyped, json))
  return verifyJwtPayload(jws, {
    typ: null,
    audience: null,
    currentDate: at(NOW),
    ...options,
  })
}

function claimError(fn: () => unknown): JwtClaimError {
  const err = thrown(fn)
  assert(err instanceof JwtClaimError)
  return err
}

function expectPlainError(fn: () => unknown) {
  const err = thrown(fn)
  assert(err instanceof Error)
  expect(err.constructor).toBe(Error)
  expect(err).not.toBeInstanceOf(JoseError)
}

// A token valid at NOW
const valid = { iat: NOW - 10, nbf: NOW - 10, exp: NOW + 60 }

describe(checkVerifyOptions, () => {
  it('accepts valid options', () => {
    checkVerifyOptions({ typ: null, audience: null })
    checkVerifyOptions({
      typ: ['dpop+jwt', null],
      audience: { sole: 'https://example.com' },
      algorithms: [],
      issuer: [],
      subject: 'did:plc:abc',
      requiredClaims: ['jti'],
      requireKid: true,
      crit: [],
      clockTolerance: 0,
      maxTokenAge: 0,
      maxLifetime: Number.MAX_SAFE_INTEGER,
      ignoreExpiration: true,
      maxLength: 1,
      currentDate: new Date(0),
    })
    checkVerifyOptions({ typ: 'JWT', audience: () => true })
    checkVerifyOptions({ typ: 'JWT', audience: [] })
  })

  test.each([
    { note: 'no options', options: undefined },
    { note: 'null options', options: null },
    { note: 'no "typ"', options: { audience: null } },
    { note: 'a numeric "typ"', options: { typ: 1, audience: null } },
    { note: 'an empty "typ" list', options: { typ: [], audience: null } },
    { note: 'a numeric "typ" entry', options: { typ: [1], audience: null } },
    { note: 'no "audience"', options: { typ: null } },
    { note: 'a numeric "audience"', options: { typ: null, audience: 1 } },
    {
      note: 'a numeric "audience" entry',
      options: { typ: null, audience: [1] },
    },
    {
      note: 'an empty object "audience"',
      options: { typ: null, audience: {} },
    },
    {
      note: 'a numeric "sole" audience',
      options: { typ: null, audience: { sole: 1 } },
    },
    ...[1.5, -1, Infinity, -Infinity, NaN, '1', 2 ** 53].map((value) => ({
      note: `a "clockTolerance" of ${String(value)}`,
      options: { typ: null, audience: null, clockTolerance: value },
    })),
    ...[0.5, -1, Infinity, '60'].map((value) => ({
      note: `a "maxTokenAge" of ${String(value)}`,
      options: { typ: null, audience: null, maxTokenAge: value },
    })),
    ...[1.5, -1, Infinity].map((value) => ({
      note: `a "maxLifetime" of ${String(value)}`,
      options: { typ: null, audience: null, maxLifetime: value },
    })),
    {
      note: 'a "currentDate" of new Date(NaN)',
      options: { typ: null, audience: null, currentDate: new Date(NaN) },
    },
    {
      note: 'a "currentDate" of new Date(undefined)',
      options: {
        typ: null,
        audience: null,
        currentDate: new Date(undefined as unknown as number),
      },
    },
    {
      note: 'a numeric "currentDate"',
      options: { typ: null, audience: null, currentDate: NOW * 1000 },
    },
    {
      note: 'a "maxLength" of 0',
      options: { typ: null, audience: null, maxLength: 0 },
    },
    {
      note: 'a fractional "maxLength"',
      options: { typ: null, audience: null, maxLength: 1.5 },
    },
    {
      note: 'a string "algorithms"',
      options: { typ: null, audience: null, algorithms: 'ES256' },
    },
    {
      note: 'a string "crit"',
      options: { typ: null, audience: null, crit: 'b64' },
    },
    {
      note: 'a string "requiredClaims"',
      options: { typ: null, audience: null, requiredClaims: 'jti' },
    },
    {
      note: 'a numeric "issuer"',
      options: { typ: null, audience: null, issuer: 1 },
    },
    {
      note: 'a numeric "issuer" entry',
      options: { typ: null, audience: null, issuer: [1] },
    },
    {
      note: 'a numeric "subject"',
      options: { typ: null, audience: null, subject: 1 },
    },
    ...['false', 'true', 0, 1, null].flatMap((value) =>
      ['ignoreExpiration', 'requireKid'].map((name) => ({
        note: `a "${name}" of ${JSON.stringify(value)}`,
        options: { typ: null, audience: null, [name]: value },
      })),
    ),
  ])('throws a plain Error for $note', ({ options }) => {
    expectPlainError(() =>
      checkVerifyOptions(options as unknown as VerifyOptions<string>),
    )
  })
})

describe(validateJwtHeader, () => {
  type Row = {
    note: string
    header: Record<string, unknown>
    options?: Pick<VerifyOptions<string>, 'algorithms' | 'crit' | 'requireKid'>
    embedded?: boolean
  }

  const header = (value: Record<string, unknown>) =>
    parseCompactJws(compactJws(value, {})).header

  test.each([
    { note: 'a registered "alg"', header: { alg: 'ES256' } },
    {
      note: 'an allowed "alg"',
      header: { alg: 'PS256' },
      options: { algorithms: ['ES256', 'PS256'] },
    },
    { note: 'ML-DSA', header: { alg: 'ML-DSA-65' } },
    {
      note: 'a recognised "crit" extension',
      header: { alg: 'ES256', crit: ['exp'], exp: 1 },
      options: { crit: ['exp'] },
    },
    {
      note: 'a recognised "b64": true',
      header: { alg: 'ES256', crit: ['b64'], b64: true },
      options: { crit: ['b64'] },
    },
    {
      note: '"x5c", "x5t" and "x5t#S256", which are ignored',
      header: { alg: 'ES256', x5c: ['a'], x5t: 'b', 'x5t#S256': 'c' },
    },
    { note: 'a "cty" other than JWT', header: { alg: 'ES256', cty: 'json' } },
    {
      note: 'a "kid" when required',
      header: { alg: 'ES256', kid: 'k1' },
      options: { requireKid: true },
    },
    {
      note: 'an embedded "jwk"',
      header: { alg: 'ES256', jwk: { kty: 'EC' } },
      embedded: true,
    },
  ] as Row[])('accepts $note', ({ header: value, options = {}, embedded }) => {
    validateJwtHeader(header(value), options, embedded)
  })

  test.each([
    {
      note: 'an "alg" outside "algorithms"',
      header: { alg: 'ES384' },
      options: { algorithms: ['ES256'] },
      error: JwsAlgorithmNotAllowedError,
    },
    {
      note: '"none" outside "algorithms"',
      header: { alg: 'none' },
      options: { algorithms: ['ES256'] },
      error: JwsAlgorithmNotAllowedError,
    },
    { note: '"none"', header: { alg: 'none' }, error: JwsUnsupportedError },
    {
      note: '"none", even if allowed',
      header: { alg: 'none' },
      options: { algorithms: ['none'] },
      error: JwsUnsupportedError,
    },
    {
      note: 'an unknown "alg"',
      header: { alg: 'XX256' },
      error: JwsUnsupportedError,
    },
    { note: 'Ed448', header: { alg: 'Ed448' }, error: JwsUnsupportedError },
    {
      note: 'a JWE "alg"',
      header: { alg: 'RSA-OAEP' },
      error: JwsUnsupportedError,
    },
    {
      note: 'a lowercase "alg"',
      header: { alg: 'es256' },
      error: JwsUnsupportedError,
    },
    {
      note: 'an "alg" named after an Object.prototype member',
      header: { alg: 'toString' },
      error: JwsUnsupportedError,
    },
    {
      note: 'an unrecognised "crit" extension',
      header: { alg: 'ES256', crit: ['exp'], exp: 1 },
      error: JwsUnsupportedError,
    },
    {
      note: 'a missing "crit" extension',
      header: { alg: 'ES256', crit: ['exp'] },
      options: { crit: ['exp'] },
      error: JwsInvalidError,
    },
    {
      note: 'an inherited "crit" extension',
      header: { alg: 'ES256', crit: ['toString'] },
      options: { crit: ['toString'] },
      error: JwsInvalidError,
    },
    {
      note: '"b64" in "crit"',
      header: { alg: 'ES256', crit: ['b64'], b64: false },
      error: JwsUnsupportedError,
    },
    {
      note: '"b64" outside "crit"',
      header: { alg: 'ES256', b64: true },
      options: { crit: ['b64'] },
      error: JwsUnsupportedError,
    },
    {
      note: '"b64": false',
      header: { alg: 'ES256', crit: ['b64'], b64: false },
      options: { crit: ['b64'] },
      error: JwsInvalidError,
    },
    {
      note: 'a "jku"',
      header: { alg: 'ES256', jku: 'https://example.com/jwks' },
      error: JwsInvalidError,
    },
    {
      note: 'a "jku", when embedded',
      header: { alg: 'ES256', jku: 'https://a.b', jwk: { kty: 'EC' } },
      embedded: true,
      error: JwsInvalidError,
    },
    {
      note: 'an "x5u"',
      header: { alg: 'ES256', x5u: 'https://example.com/x5u' },
      error: JwsInvalidError,
    },
    {
      note: 'a "jwk", when not embedded',
      header: { alg: 'ES256', jwk: { kty: 'EC' } },
      error: JwsInvalidError,
    },
    {
      note: 'no "jwk", when embedded',
      header: { alg: 'ES256' },
      embedded: true,
      error: JwsInvalidError,
    },
    ...['JWT', 'jwt', 'application/JWT'].map((cty) => ({
      note: `a "cty" of ${cty}`,
      header: { alg: 'ES256', cty },
      error: JwsInvalidError,
    })),
    {
      note: 'no "kid", when required',
      header: { alg: 'ES256' },
      options: { requireKid: true },
      error: JwsInvalidError,
    },
  ] as (Row & { error: new () => Error })[])(
    'rejects $note',
    ({ header: value, options = {}, embedded, error }) => {
      expect(() => validateJwtHeader(header(value), options, embedded)).toThrow(
        error,
      )
    },
  )

  it('checks "crit" before "alg" (jose order)', () => {
    expect(() =>
      validateJwtHeader(header({ alg: 'none', crit: ['x'], x: 1 }), {
        algorithms: ['ES256'],
      }),
    ).toThrow(JwsUnsupportedError)
  })
})

describe(validateJwtClaims, () => {
  it('returns the header, payload and acceptableUntil', () => {
    const header = { alg: 'ES256', typ: 'JWT' }
    const payload = { ...valid, sub: 'did:plc:abc' }
    const result = validate(payload, { typ: 'jwt' }, header)
    expect(result).toEqual({
      protectedHeader: header,
      payload,
      acceptableUntil: NOW + 60,
    })
    expect(result.payload).toBe(payload)
  })

  it('checks the options first', () => {
    expectPlainError(() =>
      validate({}, { typ: 'at+jwt', clockTolerance: 0.5 }, untyped),
    )
  })

  describe('typ', () => {
    test.each([
      { check: 'dpop+jwt', typ: 'dpop+jwt', ok: true },
      { check: 'dpop+jwt', typ: 'DPoP+JWT', ok: true },
      { check: 'dpop+jwt', typ: 'application/dpop+jwt', ok: true },
      { check: 'application/dpop+jwt', typ: 'dpop+jwt', ok: true },
      { check: 'dpop+jwt', typ: 'APPLICATION/DPOP+JWT', ok: true },
      { check: 'dpop+jwt', typ: 'jwt', ok: false },
      { check: 'dpop+jwt', typ: 'text/dpop+jwt', ok: false },
      { check: 'dpop+jwt', typ: undefined, ok: false },
      { check: 'JWT', typ: 'jwt', ok: true },
      { check: 'JWT', typ: undefined, ok: false },
      { check: null, typ: undefined, ok: true },
      { check: null, typ: 'JWT', ok: true },
      { check: null, typ: 'application/jwt', ok: true },
      { check: null, typ: 'at+jwt', ok: false },
      { check: null, typ: '', ok: false },
      { check: [null, 'oauth-authz-req+jwt'], typ: undefined, ok: true },
      {
        check: [null, 'oauth-authz-req+jwt'],
        typ: 'OAUTH-AUTHZ-REQ+JWT',
        ok: true,
      },
      { check: [null, 'oauth-authz-req+jwt'], typ: 'at+jwt', ok: false },
    ])('$check vs $typ: $ok', ({ check, typ, ok }) => {
      const header = typ === undefined ? untyped : { ...untyped, typ }
      const run = () => validate(valid, { typ: check }, header)
      if (ok) {
        run()
      } else {
        const err = claimError(run)
        expect(err).toMatchObject({ claim: 'typ', reason: 'check_failed' })
      }
    })
  })

  describe('audience', () => {
    const aud = 'https://pds.example'
    test.each([
      { note: 'a string', check: aud, value: aud, ok: true },
      {
        note: 'a string, in an array',
        check: aud,
        value: ['x', aud],
        ok: true,
      },
      { note: 'a string, not matching', check: aud, value: 'x', ok: false },
      { note: 'a list', check: ['x', aud], value: aud, ok: true },
      {
        note: 'a list, in an array',
        check: ['x', aud],
        value: ['y', aud],
        ok: true,
      },
      {
        note: 'a list, not matching',
        check: ['x', aud],
        value: ['y'],
        ok: false,
      },
      { note: 'an empty list', check: [], value: aud, ok: false },
      { note: 'a sole value', check: { sole: aud }, value: aud, ok: true },
      {
        note: 'a sole value, in a 1-element array',
        check: { sole: aud },
        value: [aud],
        ok: true,
      },
      {
        note: 'a sole value, with others',
        check: { sole: aud },
        value: [aud, 'x'],
        ok: false,
      },
      {
        note: 'a function',
        check: (v: string) => v.startsWith('https://'),
        value: ['x', aud],
        ok: true,
      },
      {
        note: 'a function, not matching',
        check: (v: string) => v === 'y',
        value: ['x', aud],
        ok: false,
      },
      {
        note: 'a function returning a truthy non-boolean',
        check: (() => 1) as unknown as (v: string) => boolean,
        value: aud,
        ok: false,
      },
      { note: 'null', check: null, value: ['x', 'y'], ok: true },
    ])('$note', ({ check, value, ok }) => {
      const run = () => validate({ ...valid, aud: value }, { audience: check })
      if (ok) {
        run()
      } else {
        const err = claimError(run)
        expect(err).toMatchObject({ claim: 'aud', reason: 'check_failed' })
      }
    })

    it('requires "aud" unless the check is null', () => {
      expect(
        claimError(() => validate(valid, { audience: aud })),
      ).toMatchObject({ claim: 'aud', reason: 'missing' })
      validate(valid, { audience: null })
    })
  })

  describe('presence', () => {
    test.each([
      { note: '"exp"', payload: { iat: NOW }, claim: 'exp' },
      {
        note: '"iat" under maxTokenAge',
        payload: { exp: NOW + 1 },
        options: { maxTokenAge: 60 },
        claim: 'iat',
      },
      {
        note: '"iat" under maxLifetime',
        payload: { exp: NOW + 1 },
        options: { maxLifetime: 60 },
        claim: 'iat',
      },
      {
        note: '"exp" under maxLifetime',
        payload: { iat: NOW },
        options: { maxTokenAge: 60, maxLifetime: 60 },
        claim: 'exp',
      },
      {
        note: '"exp" under ignoreExpiration',
        payload: { iat: NOW },
        options: { ignoreExpiration: true },
        claim: 'exp',
      },
      {
        note: '"iss"',
        payload: valid,
        options: { issuer: 'x' },
        claim: 'iss',
      },
      {
        note: '"sub"',
        payload: valid,
        options: { subject: 'x' },
        claim: 'sub',
      },
      {
        note: 'a required claim',
        payload: valid,
        options: { requiredClaims: ['jti'] },
        claim: 'jti',
      },
      {
        note: 'a required claim set to null',
        payload: { ...valid, jti: null },
        options: { requiredClaims: ['jti'] },
        claim: 'jti',
      },
      {
        note: 'a required claim named after an Object.prototype member',
        payload: valid,
        options: { requiredClaims: ['toString'] },
        claim: 'toString',
      },
    ])('reports a missing $note', ({ payload, options = {}, claim }) => {
      expect(claimError(() => validate(payload, options))).toMatchObject({
        claim,
        reason: 'missing',
        code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
      })
    })

    it('does not require "exp" under maxTokenAge', () => {
      const result = validate({ iat: NOW }, { maxTokenAge: 60 })
      expect(result.acceptableUntil).toBe(NOW + 61)
    })

    it('accepts a null required claim only as a value when not listed', () => {
      validate({ ...valid, foo: null })
      validate({ ...valid, foo: false }, { requiredClaims: ['foo'] })
    })
  })

  describe('registered claim types', () => {
    test.each([
      { claim: 'iss', value: 1 },
      { claim: 'iss', value: null },
      { claim: 'iss', value: ['x'] },
      { claim: 'sub', value: 1 },
      { claim: 'sub', value: null },
      { claim: 'aud', value: 1 },
      { claim: 'aud', value: null },
      { claim: 'aud', value: [] },
      { claim: 'aud', value: ['x', 1] },
      { claim: 'aud', value: { sole: 'x' } },
      { claim: 'jti', value: '' },
      { claim: 'jti', value: 'x'.repeat(257) },
      { claim: 'jti', value: 1 },
      { claim: 'jti', value: null },
    ])('rejects a "$claim" of $value', ({ claim, value }) => {
      expect(
        claimError(() => validate({ ...valid, [claim]: value })),
      ).toMatchObject({ claim, reason: 'invalid' })
    })

    test.each([
      { claim: 'iss', value: '' },
      { claim: 'sub', value: '' },
      { claim: 'aud', value: '' },
      { claim: 'aud', value: ['x', 'y'] },
      { claim: 'jti', value: 'x' },
      { claim: 'jti', value: 'x'.repeat(256) },
    ])('accepts a "$claim" of $value', ({ claim, value }) => {
      validate({ ...valid, [claim]: value })
    })

    it('checks types even without an option', () => {
      expect(claimError(() => validate({ ...valid, iss: 1 }))).toMatchObject({
        claim: 'iss',
        reason: 'invalid',
      })
    })

    test.each([
      {
        note: 'an issuer',
        options: { issuer: 'a' },
        payload: { iss: 'b' },
        claim: 'iss',
      },
      {
        note: 'an issuer list',
        options: { issuer: ['a', 'b'] },
        payload: { iss: 'c' },
        claim: 'iss',
      },
      {
        note: 'a subject',
        options: { subject: 'a' },
        payload: { sub: 'b' },
        claim: 'sub',
      },
    ])('checks $note', ({ options, payload, claim }) => {
      expect(
        claimError(() => validate({ ...valid, ...payload }, options)),
      ).toMatchObject({ claim, reason: 'check_failed' })
      validate({ ...valid, ...payload, [claim]: 'a' }, options)
    })
  })

  describe('NumericDate', () => {
    // A token valid at NOW whose claim is replaced by raw JSON
    const json = (claim: string, raw: string) =>
      `{${Object.entries({ ...valid, [claim]: raw })
        .map(([k, v]) => `"${k}":${v}`)
        .join(',')}}`

    describe.each(['iat', 'nbf', 'exp'])('%s', (claim) => {
      test.each([
        { raw: '-1' },
        { raw: '253402300800' },
        { raw: '1e400' },
        { raw: '-1e400' },
        { raw: '"123"' },
        { raw: 'null' },
        { raw: 'true' },
        { raw: '[1]' },
      ])('rejects $raw as invalid', ({ raw }) => {
        expect(claimError(() => validateJson(json(claim, raw)))).toMatchObject({
          claim,
          reason: 'invalid',
          code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
        })
      })

      test.each([{ raw: '253402300799.5' }, { raw: '-0' }, { raw: '0' }])(
        'accepts $raw in range',
        ({ raw }) => {
          try {
            validateJson(json(claim, raw))
          } catch (err) {
            // Only the timestamp checks may fail
            assert(err instanceof JwtClaimError)
            expect(err.reason).toBe('check_failed')
          }
        },
      )
    })

    it('accepts fractional values', () => {
      const result = validate({
        iat: NOW - 0.5,
        nbf: NOW - 1.25,
        exp: NOW + 10.75,
      })
      expect(result.acceptableUntil).toBe(NOW + 10)
    })

    it('accepts the range ends that are in range', () => {
      expect(
        validate({ iat: -0, nbf: 0, exp: 253402300799.5 }).acceptableUntil,
      ).toBe(253402300799)
    })

    describe('at tol = 0, exact time', () => {
      // t = NOW + 0.5
      const currentDate = atMs(NOW * 1000 + 500)

      it('accepts an "nbf" 0.3 s before t, rejects one 0.3 s after', () => {
        validate({ ...valid, nbf: NOW + 0.2 }, { currentDate })
        expect(
          claimError(() =>
            validate({ ...valid, nbf: NOW + 0.8 }, { currentDate }),
          ),
        ).toMatchObject({ claim: 'nbf', reason: 'check_failed' })
      })

      it('accepts an "iat" 0.3 s before t under maxTokenAge, rejects one 0.3 s after', () => {
        const options = { currentDate, maxTokenAge: 60 }
        validate({ iat: NOW + 0.2 }, options)
        const err = claimError(() => validate({ iat: NOW + 0.8 }, options))
        expect(err).not.toBeInstanceOf(JwtExpiredError)
        expect(err).toMatchObject({ claim: 'iat', reason: 'check_failed' })
      })

      it('rejects a fractional "exp" during its last partial second', () => {
        // floor(exp) <= now: up to 1 s early, never late
        expect(
          claimError(() =>
            validate({ ...valid, exp: NOW + 0.9 }, { currentDate }),
          ),
        ).toBeInstanceOf(JwtExpiredError)
        validate({ ...valid, exp: NOW + 1.1 }, { currentDate })
      })
    })
  })

  describe('time checks', () => {
    test.each([
      {
        note: 'an "nbf" in the future',
        payload: { ...valid, nbf: NOW + 1 },
        claim: 'nbf',
      },
      {
        note: 'an "nbf" beyond the tolerance',
        payload: { ...valid, nbf: NOW + 6 },
        options: { clockTolerance: 5 },
        claim: 'nbf',
      },
      {
        note: 'an "iat" more than 60 s ahead',
        payload: { ...valid, iat: NOW + 61 },
        claim: 'iat',
      },
      {
        note: 'an "iat" beyond a tolerance over 60 s',
        payload: { ...valid, iat: NOW + 91, exp: NOW + 100 },
        options: { clockTolerance: 90 },
        claim: 'iat',
      },
      {
        note: 'an "iat" ahead under maxTokenAge',
        payload: { iat: NOW + 1 },
        options: { maxTokenAge: 60 },
        claim: 'iat',
      },
      {
        note: 'an "iat" ahead under maxLifetime',
        payload: { iat: NOW + 1, exp: NOW + 2 },
        options: { maxLifetime: 60 },
        claim: 'iat',
      },
      {
        note: 'an "iat" after "exp"',
        payload: { iat: NOW + 30, exp: NOW + 20 },
        claim: 'iat',
      },
      {
        note: 'an "nbf" after "exp"',
        payload: { nbf: NOW - 1, exp: NOW - 2 },
        options: { clockTolerance: 5 },
        claim: 'nbf',
      },
      {
        note: 'a lifetime over maxLifetime',
        payload: { iat: NOW, exp: NOW + 3601 },
        options: { maxLifetime: 3600 },
        claim: 'exp',
      },
    ])('rejects $note', ({ payload, options = {}, claim }) => {
      const err = claimError(() => validate(payload, options))
      expect(err).not.toBeInstanceOf(JwtExpiredError)
      expect(err).toMatchObject({
        claim,
        reason: 'check_failed',
        code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
      })
    })

    test.each([
      { note: 'an "iat" 60 s ahead', payload: { ...valid, iat: NOW + 60 } },
      {
        note: 'an "iat" ahead within the tolerance',
        payload: { iat: NOW + 5 },
        options: { maxTokenAge: 60, clockTolerance: 5 },
      },
      {
        note: 'an "nbf" within the tolerance',
        payload: { ...valid, nbf: NOW + 5 },
        options: { clockTolerance: 5 },
      },
      {
        note: 'a lifetime of maxLifetime',
        payload: { iat: NOW, exp: NOW + 3600 },
        options: { maxLifetime: 3600 },
      },
      { note: '"iat" = "exp"', payload: { iat: NOW + 30, exp: NOW + 30 } },
    ])('accepts $note', ({ payload, options = {} }) => {
      validate(payload, options)
    })

    test.each([
      { note: 'an "exp" in the past', payload: { exp: NOW }, claim: 'exp' },
      {
        note: 'an "exp" beyond the tolerance',
        payload: { exp: NOW - 5 },
        options: { clockTolerance: 5 },
        claim: 'exp',
      },
      {
        note: 'an "iat" older than maxTokenAge',
        payload: { iat: NOW - 61 },
        options: { maxTokenAge: 60 },
        claim: 'iat',
      },
    ])('reports $note as expired', ({ payload, options = {}, claim }) => {
      expect(claimError(() => validate(payload, options))).toMatchObject({
        name: 'JwtExpiredError',
        claim,
        reason: 'check_failed',
        code: 'ERR_JWT_EXPIRED',
      })
    })

    describe('ignoreExpiration', () => {
      const options = { ignoreExpiration: true }

      it('accepts an expired token', () => {
        const result = validate({ iat: NOW - 100, exp: NOW - 50 }, options)
        expect(result.acceptableUntil).toBe(Infinity)
      })

      it('accepts "iat" and "nbf" after "exp"', () => {
        // e.g. tokens minted with exp = iat - 1, refreshed then revoked
        validate({ iat: NOW - 1, nbf: NOW - 1, exp: NOW - 2 }, options)
      })

      it('still checks "nbf" and "iat"', () => {
        expect(
          claimError(() => validate({ exp: NOW - 1, nbf: NOW + 1 }, options)),
        ).toMatchObject({ claim: 'nbf' })
        expect(
          claimError(() => validate({ exp: NOW - 1, iat: NOW + 61 }, options)),
        ).toMatchObject({ claim: 'iat' })
        expect(
          claimError(() =>
            validate({ iat: NOW - 61 }, { ...options, maxTokenAge: 60 }),
          ),
        ).toBeInstanceOf(JwtExpiredError)
      })

      it('keeps maxTokenAge in acceptableUntil', () => {
        expect(
          validate({ iat: NOW, exp: NOW - 1 }, { ...options, maxTokenAge: 60 })
            .acceptableUntil,
        ).toBe(NOW + 61)
      })
    })
  })

  describe('acceptableUntil', () => {
    describe.each([0, 1, 30])('tol = %i', (clockTolerance) => {
      it('accepts until exp + tol - 1 inclusive', () => {
        const exp = NOW + 100
        const payload = { exp }
        const options = { clockTolerance }
        const lastSecond = exp + clockTolerance - 1

        for (const ms of [lastSecond * 1000, lastSecond * 1000 + 999]) {
          const result = validate(payload, {
            ...options,
            currentDate: atMs(ms),
          })
          expect(result.acceptableUntil).toBe(lastSecond + 1)
        }
        expect(
          claimError(() =>
            validate(payload, { ...options, currentDate: at(lastSecond + 1) }),
          ),
        ).toBeInstanceOf(JwtExpiredError)
      })

      it('accepts until iat + maxTokenAge + tol inclusive', () => {
        const iat = NOW - 1000
        const payload = { iat }
        const options = { clockTolerance, maxTokenAge: 60 }
        const lastSecond = iat + 60 + clockTolerance

        for (const ms of [lastSecond * 1000, lastSecond * 1000 + 999]) {
          const result = validate(payload, {
            ...options,
            currentDate: atMs(ms),
          })
          expect(result.acceptableUntil).toBe(lastSecond + 1)
        }
        expect(
          claimError(() =>
            validate(payload, { ...options, currentDate: at(lastSecond + 1) }),
          ),
        ).toBeInstanceOf(JwtExpiredError)
      })

      test.each([
        { note: 'exp first', N: NOW + 10, M: NOW - 5, maxTokenAge: 60 },
        {
          note: 'maxTokenAge first',
          N: NOW + 100,
          M: NOW - 5,
          maxTokenAge: 10,
        },
      ])(
        'is an integer for fractional claims ($note)',
        ({ N, M, maxTokenAge }) => {
          const payload = { exp: N + 0.5, iat: M + 0.5 }
          const options = { clockTolerance, maxTokenAge }
          const until = Math.min(
            N + clockTolerance,
            M + maxTokenAge + clockTolerance + 1,
          )

          const result = validate(payload, {
            ...options,
            currentDate: atMs(until * 1000 - 1),
          })
          expect(result.acceptableUntil).toBe(until)
          expect(Number.isInteger(result.acceptableUntil)).toBe(true)
          expect(
            claimError(() =>
              validate(payload, { ...options, currentDate: at(until) }),
            ),
          ).toBeInstanceOf(JwtExpiredError)
        },
      )
    })
  })

  describe("jose's check order", () => {
    // Several faults: the claim jose 6.2.19 reports (lib/jwt_claims_set.js)
    test.each([
      {
        note: 'typ before presence',
        header: { alg: 'ES256', typ: 'JWT' },
        options: { typ: 'at+jwt', issuer: 'x' },
        payload: {},
        claim: 'typ',
      },
      {
        note: 'iss, sub, aud, iat, then requiredClaims in reverse',
        options: {
          issuer: 'i',
          subject: 's',
          audience: 'a',
          maxTokenAge: 60,
          requiredClaims: ['x', 'y'],
        },
        payloads: [
          [{}, 'iss'],
          [{ iss: 'i' }, 'sub'],
          [{ iss: 'i', sub: 's' }, 'aud'],
          [{ iss: 'i', sub: 's', aud: 'a' }, 'iat'],
          [{ iss: 'i', sub: 's', aud: 'a', iat: NOW }, 'y'],
          [{ iss: 'i', sub: 's', aud: 'a', iat: NOW, y: 1 }, 'x'],
        ],
      },
      {
        note: 'requiredClaims before the implied "exp"',
        options: { requiredClaims: ['exp', 'lxm'] },
        payloads: [
          [{ iat: NOW }, 'lxm'],
          [{ iat: NOW, lxm: 'x' }, 'exp'],
        ],
      },
      {
        note: 'requiredClaims in reverse, "exp" listed last',
        options: { requiredClaims: ['lxm', 'exp'] },
        payload: { iat: NOW },
        claim: 'exp',
      },
      {
        note: 'requiredClaims before an unlisted "exp"',
        options: { requiredClaims: ['jti'] },
        payload: {},
        claim: 'jti',
      },
      {
        note: 'requiredClaims before the "iat" maxLifetime implies',
        options: { maxLifetime: 60, requiredClaims: ['iat', 'jti'] },
        payloads: [
          [{ exp: NOW + 1 }, 'jti'],
          [{ exp: NOW + 1, jti: 'x' }, 'iat'],
        ],
      },
      {
        note: 'the "iat" maxTokenAge implies before requiredClaims',
        options: { maxTokenAge: 60, requiredClaims: ['jti', 'iat'] },
        payload: {},
        claim: 'iat',
      },
      {
        note: 'presence before values',
        options: { issuer: 'i', audience: 'a' },
        payload: { ...valid, iss: 'wrong' },
        claim: 'aud',
      },
      {
        note: 'iss, sub, then aud values',
        options: { issuer: 'i', subject: 's', audience: 'a' },
        payloads: [
          [{ ...valid, iss: 'x', sub: 'x', aud: 'x' }, 'iss'],
          [{ ...valid, iss: 'i', sub: 'x', aud: 'x' }, 'sub'],
          [{ ...valid, iss: 'i', sub: 's', aud: 'x' }, 'aud'],
        ],
      },
      {
        note: 'aud before time',
        options: { audience: 'a' },
        payload: { aud: 'x', nbf: NOW + 100, exp: NOW - 100 },
        claim: 'aud',
      },
      {
        note: 'iat type before nbf type',
        payload: { iat: 'x', nbf: 'x', exp: 'x' },
        claim: 'iat',
      },
      {
        note: 'nbf type before exp',
        payload: { nbf: 'x', exp: NOW - 100 },
        claim: 'nbf',
      },
      {
        note: 'nbf before exp type',
        payload: { nbf: NOW + 100, exp: 'x' },
        claim: 'nbf',
      },
      {
        note: 'exp type before maxTokenAge',
        options: { maxTokenAge: 60 },
        payload: { iat: NOW - 100, exp: 'x' },
        claim: 'exp',
      },
      {
        note: 'exp before maxTokenAge',
        options: { maxTokenAge: 60 },
        payload: { iat: NOW - 100, exp: NOW - 100 },
        claim: 'exp',
        expired: true,
      },
      {
        note: 'exp before a future iat',
        payload: { iat: NOW + 100, exp: NOW - 100 },
        claim: 'exp',
        expired: true,
      },
      {
        note: 'maxTokenAge before maxLifetime',
        options: { maxTokenAge: 60, maxLifetime: 10 },
        payload: { iat: NOW - 100, exp: NOW + 100 },
        claim: 'iat',
        expired: true,
      },
      {
        note: 'maxLifetime before nbf > exp',
        options: { maxLifetime: 10, clockTolerance: 30 },
        payload: { iat: NOW - 20, nbf: NOW + 5, exp: NOW - 1 },
        claim: 'exp',
      },
      {
        note: 'iat > exp before nbf > exp',
        options: { clockTolerance: 30 },
        payload: { iat: NOW + 10, nbf: NOW + 10, exp: NOW - 1 },
        claim: 'iat',
      },
    ] as {
      note: string
      header?: JwsHeader
      options?: Options
      payload?: Record<string, unknown>
      claim?: string
      payloads?: [Record<string, unknown>, string][]
      expired?: boolean
    }[])('$note', ({ header, options, payload, claim, payloads, expired }) => {
      for (const [p, c] of payloads ?? [[payload!, claim!]]) {
        const err = claimError(() => validate(p, options, header))
        expect(err.claim).toBe(c)
        if (expired !== undefined) {
          expect(err instanceof JwtExpiredError).toBe(expired)
        }
      }
    })
  })

  // The model of the time rules, checked against jose 6.2.19, with its
  // presence rules extended to maxLifetime: our verdict and acceptableUntil
  // must match it exactly.
  describe('time rules model', () => {
    const LIMIT = 253402300800

    function model(
      claims: Record<string, number>,
      {
        tol = 0,
        mta,
        maxLifetime,
        ignoreExpiration = false,
      }: {
        tol?: number
        mta?: number
        maxLifetime?: number
        ignoreExpiration?: boolean
      },
      nowMs: number,
    ): { ok: false } | { ok: true; until: number } {
      const t = nowMs / 1000
      const now = Math.floor(t)
      for (const c of ['iat', 'nbf', 'exp']) {
        if (!Object.hasOwn(claims, c)) continue
        const v = claims[c]
        if (typeof v !== 'number' || !(v >= 0 && v < LIMIT))
          return { ok: false }
      }
      const { iat, nbf, exp } = claims
      if ((mta !== undefined || maxLifetime !== undefined) && iat === undefined)
        return { ok: false }
      if ((mta === undefined || maxLifetime !== undefined) && exp === undefined)
        return { ok: false }
      if (nbf !== undefined && nbf > t + tol) return { ok: false }
      if (
        exp !== undefined &&
        !ignoreExpiration &&
        Math.floor(exp) <= now - tol
      )
        return { ok: false }
      const leeway =
        mta !== undefined || maxLifetime !== undefined ? tol : Math.max(tol, 60)
      if (iat !== undefined) {
        if (mta !== undefined && now - iat - tol > mta) return { ok: false }
        if (iat > t + leeway) return { ok: false }
      }
      if (maxLifetime !== undefined && exp - iat > maxLifetime)
        return { ok: false }
      if (!ignoreExpiration && exp !== undefined) {
        if (iat !== undefined && iat > exp) return { ok: false }
        if (nbf !== undefined && nbf > exp) return { ok: false }
      }
      let until = Infinity
      if (exp !== undefined && !ignoreExpiration) until = Math.floor(exp) + tol
      if (mta !== undefined)
        until = Math.min(until, Math.floor(iat) + mta + tol + 1)
      return { ok: true, until }
    }

    it('matches on 30,000 seeded cases', () => {
      let seed = 7 >>> 0
      const rnd = () => {
        seed = (seed + 0x6d2b79f5) >>> 0
        let t = seed
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]
      const val = (frac: boolean) =>
        NOW +
        Math.floor(rnd() * 80) -
        40 +
        (frac ? pick([0.001, 0.2, 0.5, 0.999, 0.123456]) : 0)

      let accepted = 0
      for (let i = 0; i < 30_000; i++) {
        const frac = rnd() < 0.5
        const claims: Record<string, number> = {}
        for (const c of ['iat', 'nbf', 'exp']) {
          if (rnd() < 0.7) claims[c] = val(frac && rnd() < 0.7)
        }
        const opts = {
          tol: pick([0, 1, 30]),
          mta: pick([undefined, 10, 60]),
          maxLifetime: pick([undefined, undefined, 20, 3600]),
          ignoreExpiration: rnd() < 0.15,
        }
        const nowMs = NOW * 1000 + Math.floor(rnd() * 4000) - 2000

        const expected = model(claims, opts, nowMs)
        let actual: { ok: false } | { ok: true; until: number }
        try {
          const result = validate(claims, {
            clockTolerance: opts.tol,
            maxTokenAge: opts.mta,
            maxLifetime: opts.maxLifetime,
            ignoreExpiration: opts.ignoreExpiration,
            currentDate: atMs(nowMs),
          })
          actual = { ok: true, until: result.acceptableUntil }
        } catch (err) {
          assert(err instanceof JwtClaimError, String(err))
          actual = { ok: false }
        }
        expect(actual, JSON.stringify({ claims, opts, nowMs })).toEqual(
          expected,
        )
        if (actual.ok) accepted++
      }
      // Both verdicts are well represented
      expect(accepted).toBeGreaterThan(3_000)
      expect(accepted).toBeLessThan(27_000)
    })
  })
})

describe(parseJwtForVerification, () => {
  const token = compactJws({ alg: 'ES256', typ: 'JWT' }, valid)
  const options: VerifyOptions = { typ: 'JWT', audience: null }

  it('parses a token and checks its header', () => {
    const jws = parseJwtForVerification(token, options)
    expect(jws.header).toEqual({ alg: 'ES256', typ: 'JWT' })
  })

  it('checks the options before the token', () => {
    expectPlainError(() =>
      parseJwtForVerification('garbage', {
        ...options,
        clockTolerance: Infinity,
      }),
    )
    expectPlainError(() =>
      parseJwtForVerification('garbage', {
        ...options,
        currentDate: new Date(NaN),
      }),
    )
  })

  it('applies "maxLength"', () => {
    expect(() =>
      parseJwtForVerification(token, {
        ...options,
        maxLength: token.length - 1,
      }),
    ).toThrow(JwsInvalidError)
  })

  it('applies the header policy', () => {
    expect(() =>
      parseJwtForVerification(token, { ...options, algorithms: ['PS256'] }),
    ).toThrow(JwsAlgorithmNotAllowedError)
    expect(() =>
      parseJwtForVerification(token, { ...options, requireKid: true }),
    ).toThrow(JwsInvalidError)
  })

  it('takes embedded keys', () => {
    const embedded = compactJws({ alg: 'ES256', jwk: { kty: 'EC' } }, valid)
    expect(() => parseJwtForVerification(embedded, options)).toThrow(
      JwsInvalidError,
    )
    parseJwtForVerification(embedded, options, true)
  })
})

describe(verifyJwtPayload, () => {
  const options: VerifyOptions<'jti'> = {
    typ: null,
    audience: null,
    requiredClaims: ['jti'],
    currentDate: at(NOW),
  }

  it('types the claims required by the options', () => {
    const result = validateJwtClaims<'foo'>(
      untyped,
      { ...valid, foo: 0 },
      {
        typ: null,
        audience: null,
        requiredClaims: ['foo'],
        currentDate: at(NOW),
      },
    )
    expectTypeOf(
      result.payload.foo,
    ).toEqualTypeOf<NonNullable<unknown> | null>()
    expect(result.payload.foo).toBe(0)
  })

  it('decodes and validates the payload', () => {
    const payload = { ...valid, jti: 'abc' }
    const result = verifyJwtPayload(
      parseCompactJws(compactJws(untyped, payload)),
      options,
    )
    expect(result).toEqual({
      protectedHeader: untyped,
      payload,
      acceptableUntil: NOW + 60,
    })
    expectTypeOf(result.payload.jti).toEqualTypeOf<string>()
    expectTypeOf(result.payload.exp).toEqualTypeOf<number | undefined>()
    expectTypeOf(result.payload).toExtend<JwtClaimsSet>()
  })

  it('rejects a malformed payload', () => {
    expect(() =>
      verifyJwtPayload(parseCompactJws(compactJws(untyped, '[]')), options),
    ).toThrow(JwtInvalidError)
  })

  it('rejects invalid claims', () => {
    expect(() =>
      verifyJwtPayload(parseCompactJws(compactJws(untyped, valid)), options),
    ).toThrow(JwtClaimError)
  })
})
