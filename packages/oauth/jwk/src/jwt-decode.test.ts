import { assert, describe, expect, it, test } from 'vitest'
import { ecP256 } from './_jwk-fixtures.test.js'
import { SIGNATURE, compactJws, segment, thrown } from './_jws-fixtures.test.js'
import { JwsInvalidError, JwtInvalidError, JwtVerifyError } from './errors.js'
import { decodeJwtHeaderUnverified, decodeJwtUnverified } from './jwt-decode.js'

const header = { alg: 'ES256K', typ: 'JWT' }
const payload = {
  iss: 'did:plc:abc',
  aud: 'did:web:api.bsky.app',
  exp: 1796774460,
  lxm: 'app.bsky.feed.getFeedSkeleton',
}
const token = compactJws(header, payload)

describe(decodeJwtUnverified, () => {
  it('decodes a JWT', () => {
    const jwt = decodeJwtUnverified(token)
    expect(jwt).toEqual({ header, payload })
    expect(Object.isFrozen(jwt)).toBe(true)
    expect(Object.isFrozen(jwt.header)).toBe(true)
  })

  describe('applies no schema', () => {
    test.each([
      { note: 'an "exp" out of range', payload: { exp: 253402300800 } },
      { note: 'a negative "nbf"', payload: { nbf: -1 } },
      { note: 'an infinite "exp"', payload: '{"exp":1e400}' },
      { note: 'a string "iat"', payload: { iat: '1' } },
      { note: 'a numeric "iss"', payload: { iss: 1 } },
      { note: 'an empty "aud"', payload: { aud: [] } },
      { note: 'an "htu" with a query', payload: { htu: 'https://a.b/c?d' } },
      { note: 'a "cnf.jwk" without "kid"', payload: { cnf: { jwk: ecP256 } } },
      { note: 'an empty object', payload: {} },
    ])('decodes $note', ({ payload }) => {
      expect(() =>
        decodeJwtUnverified(compactJws(header, payload)),
      ).not.toThrow()
    })

    test.each([
      { note: '"none"', header: { alg: 'none' } },
      { note: 'an unknown "alg"', header: { alg: 'XX512' } },
      { note: 'a "jku"', header: { alg: 'ES256', jku: 'https://a.b/jwks' } },
      { note: 'a "jwk"', header: { alg: 'ES256', jwk: { kty: 'EC', d: 'x' } } },
      {
        note: 'an unknown "crit"',
        header: { alg: 'ES256', crit: ['x'], x: 1 },
      },
      { note: 'a nested JWT', header: { alg: 'ES256', cty: 'JWT' } },
    ])('decodes a header with $note', ({ header }) => {
      expect(decodeJwtUnverified(compactJws(header, payload)).header).toEqual(
        header,
      )
    })
  })

  describe('checks the syntax strictly', () => {
    test.each([
      { note: 'two segments', token: `${segment(header)}.${segment(payload)}` },
      { note: 'four segments', token: `${token}.${SIGNATURE}` },
      { note: 'a padded signature', token: `${token.slice(0, -2)}==` },
      {
        note: 'a padded header',
        token: `${segment('{"alg":"ES256" }')}==.${segment(payload)}.${SIGNATURE}`,
      },
      {
        note: 'the base64 alphabet',
        token: `${segment(header)}.${segment(payload)}.${'A'.repeat(84)}+/`,
      },
      {
        note: 'non-zero trailing bits',
        token: `${segment(header)}.${segment(payload)}.QR`,
      },
      { note: 'whitespace', token: ` ${token}` },
      {
        note: 'duplicate header members',
        token: compactJws('{"alg":"ES256","alg":"none"}', payload),
      },
      {
        note: 'a header byte order mark',
        token: compactJws(`\ufeff${JSON.stringify(header)}`, payload),
      },
      {
        note: 'an invalid header "kid"',
        token: compactJws({ ...header, kid: 1 }, payload),
      },
    ])('rejects $note with JwsInvalidError', ({ token }) => {
      expect(() => decodeJwtUnverified(token)).toThrow(JwsInvalidError)
    })

    test.each([
      { note: 'duplicate claims', payload: '{"exp":1,"exp":2}' },
      { note: 'a byte order mark', payload: `\ufeff{}` },
      {
        note: 'invalid UTF-8',
        payload: new Uint8Array([0x7b, 0x22, 0xc0, 0x22, 0x3a, 0x31, 0x7d]),
      },
      { note: 'invalid JSON', payload: '{"exp":}' },
      { note: 'an array', payload: '[]' },
    ])('rejects a payload with $note with JwtInvalidError', ({ payload }) => {
      expect(() => decodeJwtUnverified(compactJws(header, payload))).toThrow(
        JwtInvalidError,
      )
    })
  })

  it('throws nothing but JwtVerifyError for a malformed token', () => {
    for (const input of [
      '',
      '...',
      'a.b.c',
      `${token}.`,
      compactJws('{', payload),
      compactJws(header, '{'),
      compactJws(header, new Uint8Array([0xff])),
      1 as unknown as string,
    ]) {
      expect(thrown(() => decodeJwtUnverified(input))).toBeInstanceOf(
        JwtVerifyError,
      )
    }
  })

  it('takes a "maxLength"', () => {
    expect(() =>
      decodeJwtUnverified(token, { maxLength: token.length }),
    ).not.toThrow()
    expect(() =>
      decodeJwtUnverified(token, { maxLength: token.length - 1 }),
    ).toThrow(JwsInvalidError)
  })
})

describe(decodeJwtHeaderUnverified, () => {
  it('decodes the header', () => {
    expect(decodeJwtHeaderUnverified(token)).toEqual(header)
  })

  it('does not decode the payload', () => {
    expect(decodeJwtHeaderUnverified(compactJws(header, '{'))).toEqual(header)
  })

  it('checks the syntax of every segment', () => {
    const err = thrown(() =>
      decodeJwtHeaderUnverified(`${segment(header)}.e30=.${SIGNATURE}`),
    )
    assert(err instanceof JwsInvalidError)
    expect(() => decodeJwtHeaderUnverified(`${token}=`)).toThrow(
      JwsInvalidError,
    )
  })
})
