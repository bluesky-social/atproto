import { describe, expect, test } from 'vitest'
import {
  JwkError,
  JwkNotFoundError,
  JwkUnsupportedError,
  JwsInvalidError,
  JwsSignatureError,
  JwtClaimError,
  JwtCreateError,
  JwtExpiredError,
} from '@atproto/jwk'
import { AuthorizationError } from './authorization-error.js'
import { buildErrorPayload, buildErrorStatus } from './error-parser.js'

describe('buildErrorStatus and buildErrorPayload', () => {
  // Backstop for a token fault that its call site did not map
  test.each([
    { note: 'JwsInvalidError', err: new JwsInvalidError('Invalid JWS') },
    { note: 'JwsSignatureError', err: new JwsSignatureError() },
    {
      note: 'JwtClaimError',
      err: new JwtClaimError('unexpected "aud" claim value', 'aud', 'invalid'),
    },
    {
      note: 'JwtExpiredError',
      err: new JwtExpiredError(
        '"exp" claim timestamp check failed',
        'exp',
        'check_failed',
      ),
    },
  ])('maps a $note to 400 invalid_request', ({ err }) => {
    expect(buildErrorStatus(err)).toBe(400)
    expect(buildErrorPayload(err)).toEqual({
      error: 'invalid_request',
      error_description: err.message,
    })
  })

  // Own keys, configuration or platform at fault
  test.each([
    { note: 'JwkError', err: new JwkError('Unable to verify') },
    { note: 'JwkUnsupportedError', err: new JwkUnsupportedError('No ML-DSA') },
    { note: 'JwkNotFoundError', err: new JwkNotFoundError('No key') },
    { note: 'JwtCreateError', err: new JwtCreateError('Unable to sign') },
  ])('maps a $note to 500 server_error', ({ err }) => {
    expect(buildErrorStatus(err)).toBe(500)
    expect(buildErrorPayload(err)).toEqual({
      error: 'server_error',
      error_description: 'Server error',
    })
  })

  test('still maps a TypeError to 400', () => {
    const err = new TypeError('Invalid input')

    expect(buildErrorStatus(err)).toBe(400)
    expect(buildErrorPayload(err)).toEqual({
      error: 'invalid_request',
      error_description: 'Invalid input',
    })
  })
})

describe(AuthorizationError.from, () => {
  const parameters = {
    client_id: 'https://client.example/client-metadata.json',
    redirect_uri: 'https://client.example/cb',
    response_type: 'code',
  } as const

  test('redirects an internal fault as server_error', () => {
    const err = AuthorizationError.from(parameters, new JwkError('Broken key'))

    expect(err.error).toBe('server_error')
  })

  test('redirects a token fault as invalid_request', () => {
    const err = AuthorizationError.from(parameters, new JwsSignatureError())

    expect(err.error).toBe('invalid_request')
  })
})
