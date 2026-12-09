import { assert, describe, expect, it, test } from 'vitest'
import * as errors from './errors.js'
import {
  JoseError,
  JoseInternalError,
  JwkError,
  JwkNotFoundError,
  JwkUnsupportedError,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsNoMatchingKeyError,
  JwsSignatureError,
  JwsUnsupportedError,
  JwtClaimError,
  JwtCreateError,
  JwtExpiredError,
  JwtInvalidError,
  JwtVerifyError,
  isJoseError,
} from './errors.js'

const concreteErrors = [
  {
    ErrorClass: JwkError,
    code: 'ERR_JWK_INVALID',
    base: JoseInternalError,
    create: () => new JwkError(),
  },
  {
    ErrorClass: JwkUnsupportedError,
    code: 'ERR_JWK_NOT_SUPPORTED',
    base: JoseInternalError,
    create: () => new JwkUnsupportedError(),
  },
  {
    ErrorClass: JwkNotFoundError,
    code: 'ERR_JWK_NOT_FOUND',
    base: JoseInternalError,
    create: () => new JwkNotFoundError(),
  },
  {
    ErrorClass: JwtCreateError,
    code: 'ERR_JWT_CREATE',
    base: JoseInternalError,
    create: () => new JwtCreateError(),
  },
  {
    ErrorClass: JwsInvalidError,
    code: 'ERR_JWS_INVALID',
    base: JwtVerifyError,
    create: () => new JwsInvalidError(),
  },
  {
    ErrorClass: JwsUnsupportedError,
    code: 'ERR_JOSE_NOT_SUPPORTED',
    base: JwtVerifyError,
    create: () => new JwsUnsupportedError(),
  },
  {
    ErrorClass: JwsAlgorithmNotAllowedError,
    code: 'ERR_JOSE_ALG_NOT_ALLOWED',
    base: JwtVerifyError,
    create: () => new JwsAlgorithmNotAllowedError(),
  },
  {
    ErrorClass: JwsNoMatchingKeyError,
    code: 'ERR_JWKS_NO_MATCHING_KEY',
    base: JwtVerifyError,
    create: () => new JwsNoMatchingKeyError(),
  },
  {
    ErrorClass: JwsSignatureError,
    code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
    base: JwtVerifyError,
    create: () => new JwsSignatureError(),
  },
  {
    ErrorClass: JwtInvalidError,
    code: 'ERR_JWT_INVALID',
    base: JwtVerifyError,
    create: () => new JwtInvalidError(),
  },
  {
    ErrorClass: JwtClaimError,
    code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
    base: JwtVerifyError,
    create: () =>
      new JwtClaimError('"nbf" claim check failed', 'nbf', 'check_failed'),
  },
  {
    ErrorClass: JwtExpiredError,
    code: 'ERR_JWT_EXPIRED',
    base: JwtVerifyError,
    create: () =>
      new JwtExpiredError('"exp" claim check failed', 'exp', 'check_failed'),
  },
].map((row) => ({ ...row, note: row.ErrorClass.name }))

const abstractErrors: unknown[] = [JoseError, JoseInternalError, JwtVerifyError]

describe('error classes', () => {
  it('lists every exported class', () => {
    const exported = Object.values(errors).filter(
      (value) => typeof value === 'function' && value !== isJoseError,
    )
    expect(new Set(exported)).toEqual(
      new Set([
        ...abstractErrors,
        ...concreteErrors.map(({ ErrorClass }) => ErrorClass),
      ]),
    )
  })

  test.each(concreteErrors)('$note', ({ ErrorClass, code, base, create }) => {
    const err = create()
    assert(err instanceof ErrorClass)
    expect(err).toBeInstanceOf(JoseError)
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe(ErrorClass.name)
    expect(err.code).toBe(code)
    expect(err.message).not.toBe('')
    expect(isJoseError(err)).toBe(true)

    // The two bases partition JoseError
    expect(err).toBeInstanceOf(base)
    expect(err instanceof JwtVerifyError).toBe(base !== JoseInternalError)
    expect(err instanceof JoseInternalError).toBe(base === JoseInternalError)

    // No HTTP fields that error middlewares would pick up
    expect(err).not.toHaveProperty('status')
    expect(err).not.toHaveProperty('statusCode')
    expect(err).not.toHaveProperty('expose')
  })

  test.each(concreteErrors)('$note keeps its cause', ({ ErrorClass }) => {
    const cause = new Error('platform failure: <key bytes>')
    const err =
      ErrorClass === JwtClaimError || ErrorClass === JwtExpiredError
        ? new ErrorClass('check failed', 'exp', 'check_failed', { cause })
        : new (ErrorClass as typeof JwkError)('message', { cause })
    expect(err.cause).toBe(cause)
    expect(err.message).toBe(
      err instanceof JwtClaimError ? 'check failed' : 'message',
    )

    // Serializes to its name and code, never its cause
    const json = JSON.stringify(err)
    expect(JSON.parse(json)).toMatchObject({ name: err.name, code: err.code })
    expect(json).not.toContain('<key bytes>')
  })

  it('JwkError is not a TypeError', () => {
    expect(new JwkError()).not.toBeInstanceOf(TypeError)
  })
})

describe(JwtClaimError, () => {
  it('exposes the claim and reason', () => {
    const err = new JwtClaimError('"iss" claim missing', 'iss', 'missing')
    expect(err.claim).toBe('iss')
    expect(err.reason).toBe('missing')
    expect(JSON.parse(JSON.stringify(err))).toEqual({
      name: 'JwtClaimError',
      code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
      claim: 'iss',
      reason: 'missing',
    })
  })
})

describe(JwtExpiredError, () => {
  it('is a claim error', () => {
    const err = new JwtExpiredError('"iat" too old', 'iat', 'check_failed')
    assert(err instanceof JwtClaimError)
    expect(err.claim).toBe('iat')
    expect(err.code).toBe('ERR_JWT_EXPIRED')
  })
})

describe(isJoseError, () => {
  test.each([
    { note: 'a plain Error', value: new Error('x') },
    { note: 'a TypeError', value: new TypeError('x') },
    {
      note: 'an object with a JOSE code (e.g. from jose itself)',
      value: Object.assign(new Error('x'), { code: 'ERR_JWK_INVALID' }),
    },
    { note: 'null', value: null },
    { note: 'a string', value: 'ERR_JWT_INVALID' },
  ])('$note', ({ value }) => {
    expect(isJoseError(value)).toBe(false)
  })
})
