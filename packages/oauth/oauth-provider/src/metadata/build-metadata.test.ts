import { describe, expect, test } from 'vitest'
import { InvalidDpopProofError } from '../errors/invalid-dpop-proof-error.js'
import { getVerifyAlgorithms } from '../lib/jws-algorithms.js'
import { buildMetadata } from './build-metadata.js'

describe(buildMetadata, () => {
  const metadata = buildMetadata('https://pds.example')

  test.each([
    'dpop_signing_alg_values_supported',
    'token_endpoint_auth_signing_alg_values_supported',
    'request_object_signing_alg_values_supported',
  ] as const)('%s', (name) => {
    const algs = metadata[name]

    // One list, advertised and enforced alike
    expect(algs).toEqual(getVerifyAlgorithms())
    expect(algs?.[0]).toBe('ES256')
    expect(algs).not.toContain('none')
    expect(algs).not.toContain('HS256')

    const mlDsa = algs!.findIndex((alg) => alg.startsWith('ML-DSA-'))
    if (mlDsa !== -1) {
      // ML-DSA last
      expect(algs!.slice(mlDsa).every((alg) => alg.startsWith('ML-DSA-'))).toBe(
        true,
      )
    }
  })
})

describe('DPoP WWW-Authenticate challenge', () => {
  test('advertises the verified algorithms', () => {
    const err = new InvalidDpopProofError('Invalid DPoP proof')

    expect(err.wwwAuthenticateHeader).toContain(
      `algs="${getVerifyAlgorithms().join(' ')}"`,
    )
  })
})
