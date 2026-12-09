import { assert, describe, expect, it, test, vi } from 'vitest'
import { SIGNATURE, compactJws, segment, thrown } from './_jws-fixtures.test.js'
import {
  JwkError,
  JwsInvalidError,
  JwtCreateError,
  JwtInvalidError,
  JwtVerifyError,
} from './errors.js'
import {
  DEFAULT_MAX_JWS_LENGTH,
  decodeJwsPayload,
  encodeCompactJws,
  hasDuplicateMemberNames,
  parseCompactJws,
} from './jws.js'

const header = { alg: 'ES256', typ: 'dpop+jwt' }
const payload = { iss: 'https://example.com', iat: 1 }

// Segments for the rows that vary another one
const h = segment(header)
const p = segment(payload)

const BOM = [0xef, 0xbb, 0xbf]
const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((v) =>
      typeof v === 'string' ? Array.from(Buffer.from(v, 'utf8')) : [v],
    ),
  )

function expectJwsInvalid(
  fn: () => unknown,
  cause?: abstract new (...args: never[]) => Error,
) {
  const err = thrown(fn)
  assert(err instanceof JwsInvalidError)
  if (cause) expect(err.cause).toBeInstanceOf(cause)
}

describe(parseCompactJws, () => {
  it('parses a compact JWS', () => {
    const jws = parseCompactJws(compactJws(header, payload))

    expect(jws.header).toEqual(header)
    expect(jws.payloadB64).toBe(p)
    expect(Buffer.from(jws.signingInput).toString('latin1')).toBe(`${h}.${p}`)
    expect(Buffer.from(jws.signature)).toEqual(Buffer.alloc(64, 0x5a))
    expect(Object.isFrozen(jws)).toBe(true)
  })

  it('freezes the header shallowly, with "jwk" and "crit"', () => {
    const jws = parseCompactJws(
      compactJws(
        {
          alg: 'ES256',
          crit: ['exp'],
          exp: 1,
          jwk: { kty: 'EC', key_ops: ['verify'] },
          other: { a: 1 },
        },
        payload,
      ),
    )

    expect(Object.isFrozen(jws.header)).toBe(true)
    expect(Object.isFrozen(jws.header.crit)).toBe(true)
    expect(Object.isFrozen(jws.header.jwk)).toBe(true)
    expect(Object.isFrozen(jws.header.other)).toBe(false)
  })

  it('does not decode the payload', () => {
    // Canonical base64url, but neither UTF-8 nor JSON
    const jws = parseCompactJws(`${h}.${segment(bytes(0xff))}.${SIGNATURE}`)
    expect(jws.payloadB64).toBe('_w')
  })

  it('keeps "__proto__" as a plain member', () => {
    const jws = parseCompactJws(
      compactJws('{"alg":"ES256","__proto__":{"typ":"x"}}', payload),
    )
    expect(Object.getPrototypeOf(jws.header)).toBe(Object.prototype)
    expect(jws.header.typ).toBeUndefined()
  })

  test.each([
    { note: 'a string with ":"', header: '{"alg":"ES256","a":"x\\":","b":1}' },
    {
      note: 'the same name in sibling objects',
      header: '{"alg":"ES256","a":{"x":1},"b":{"x":2},"c":[{"x":1},{"x":2}]}',
    },
    {
      note: 'whitespace',
      header: ' {\n\t"alg" : "ES256" ,\r\n"typ":"JWT" } ',
    },
    {
      note: 'unknown members',
      header: '{"alg":"ES256","x5c":["a"],"foo":null}',
    },
    { note: 'non-ASCII members', header: '{"alg":"ES256","é":"ü😀"}' },
  ])('accepts a header with $note', ({ header }) => {
    expect(parseCompactJws(compactJws(header, payload)).header.alg).toBe(
      'ES256',
    )
  })

  describe('segments', () => {
    // 16 bytes: 2 characters in its last quantum
    const shortHeader = segment('{"alg":"ES256" }')

    test.each([
      { note: 'no dot', token: `${h}${p}${SIGNATURE}` },
      { note: 'two segments', token: `${h}.${p}` },
      { note: 'an empty signature', token: `${h}.${p}.` },
      { note: 'four segments', token: `${h}.${p}.${SIGNATURE}.${SIGNATURE}` },
      { note: 'an empty header', token: `.${p}.${SIGNATURE}` },
      { note: 'an empty payload', token: `${h}..${SIGNATURE}` },
      { note: 'dots only', token: '..' },
      { note: 'an empty string', token: '' },
      { note: 'a padded header', token: `${shortHeader}==.${p}.${SIGNATURE}` },
      { note: 'a padded payload', token: `${h}.e30=.${SIGNATURE}` },
      { note: 'a padded signature', token: `${h}.${p}.QQ==` },
      { note: 'the base64 alphabet', token: `${h}.${p}.${'A'.repeat(84)}+/` },
      {
        note: 'non-zero trailing bits in the header',
        token: `${shortHeader.slice(0, -1)}R.${p}.${SIGNATURE}`,
      },
      {
        note: 'non-zero trailing bits in the payload',
        token: `${h}.QR.${SIGNATURE}`,
      },
      {
        note: 'non-zero trailing bits in the signature',
        token: `${h}.${p}.QR`,
      },
      { note: 'a truncated quantum', token: `${h}.${p}.AAAAA` },
      { note: 'whitespace', token: `${h}.${p}.${SIGNATURE} ` },
      { note: 'a line break', token: `${h}.\n${p}.${SIGNATURE}` },
      { note: 'a non-ASCII character', token: `${h}.${p}.${SIGNATURE}é` },
    ])('rejects $note', ({ token }) => {
      expectJwsInvalid(() => parseCompactJws(token))
    })

    it('checks the header segment used by these rows', () => {
      expect(shortHeader.length % 4).toBe(2)
      expect(() =>
        parseCompactJws(`${shortHeader}.${p}.${SIGNATURE}`),
      ).not.toThrow()
    })

    test.each([
      { note: 'a number', token: 1 },
      { note: 'null', token: null },
      { note: 'bytes', token: Buffer.from(compactJws(header, payload)) },
    ])('rejects $note', ({ token }) => {
      expectJwsInvalid(() => parseCompactJws(token as unknown as string))
    })
  })

  describe('length', () => {
    const prefix = `${h}.${p}.`

    it(`accepts ${DEFAULT_MAX_JWS_LENGTH} characters by default`, () => {
      expect(DEFAULT_MAX_JWS_LENGTH).toBe(32768)
      // The longest canonical signature segment that fits
      let length = DEFAULT_MAX_JWS_LENGTH - prefix.length
      if (length % 4 === 1) length--
      const token = prefix + 'A'.repeat(length)
      expect(token.length).toBeGreaterThanOrEqual(DEFAULT_MAX_JWS_LENGTH - 1)

      expect(() => parseCompactJws(token)).not.toThrow()
    })

    it('rejects a longer token before decoding it', () => {
      // Not a JWS at all: rejected for its length alone
      const err = thrown(() =>
        parseCompactJws('!'.repeat(DEFAULT_MAX_JWS_LENGTH + 1)),
      )
      assert(err instanceof JwsInvalidError)
      expect(err.message).toMatch(/too long/)
    })

    it('takes a "maxLength"', () => {
      const token = compactJws(header, payload)
      expect(() =>
        parseCompactJws(token, { maxLength: token.length }),
      ).not.toThrow()
      expectJwsInvalid(() =>
        parseCompactJws(token, { maxLength: token.length - 1 }),
      )
    })

    test.each([
      { note: '0', maxLength: 0 },
      { note: 'a negative number', maxLength: -1 },
      { note: 'a fraction', maxLength: 1.5 },
      { note: 'NaN', maxLength: NaN },
      { note: 'Infinity', maxLength: Infinity },
      { note: 'a string', maxLength: '100' },
    ])('throws a plain Error for a "maxLength" of $note', ({ maxLength }) => {
      const err = thrown(() =>
        parseCompactJws(compactJws(header, payload), {
          maxLength: maxLength as number,
        }),
      )
      assert(err instanceof Error)
      expect(err.constructor).toBe(Error)
    })
  })

  describe('header encoding', () => {
    const prefix = '{"alg":"ES256","x":"'

    test.each([
      { note: 'invalid UTF-8', header: bytes(prefix, 0xff, '"}') },
      { note: 'a lone continuation byte', header: bytes(prefix, 0x80, '"}') },
      { note: 'an overlong encoding', header: bytes(prefix, 0xc0, 0xaf, '"}') },
      {
        note: 'an encoded surrogate',
        header: bytes(prefix, 0xed, 0xa0, 0x80, '"}'),
      },
      { note: 'a truncated sequence', header: bytes(prefix, 0xe2, 0x82, '"}') },
      {
        note: 'a code point above U+10FFFF',
        header: bytes(prefix, 0xf4, 0x90, 0x80, 0x80, '"}'),
      },
      { note: 'a byte order mark', header: bytes(...BOM, '{"alg":"ES256"}') },
    ])('rejects $note, caused by a TypeError', ({ header }) => {
      expectJwsInvalid(
        () => parseCompactJws(compactJws(header, payload)),
        TypeError,
      )
    })

    test.each([
      { note: 'truncated JSON', header: '{"alg":"ES256"' },
      { note: 'a trailing comma', header: '{"alg":"ES256",}' },
      { note: 'single quotes', header: "{'alg':'ES256'}" },
      { note: 'a comment', header: '{"alg":"ES256"/**/}' },
      { note: 'text', header: 'nope' },
    ])('rejects $note, caused by a SyntaxError', ({ header }) => {
      expectJwsInvalid(
        () => parseCompactJws(compactJws(header, payload)),
        SyntaxError,
      )
    })

    test.each([
      { note: 'an array', header: '[{"alg":"ES256"}]' },
      { note: 'a string', header: '"ES256"' },
      { note: 'a number', header: '1' },
      { note: 'null', header: 'null' },
      { note: 'true', header: 'true' },
    ])('rejects $note', ({ header }) => {
      expectJwsInvalid(() => parseCompactJws(compactJws(header, payload)))
    })

    test.each([
      { note: 'at the top level', header: '{"alg":"ES256","alg":"HS256"}' },
      {
        note: 'in a nested object',
        header: '{"alg":"ES256","jwk":{"x":"a","x":"b"}}',
      },
      {
        note: 'in an object in an array',
        header: '{"alg":"ES256","a":[1,{"x":1,"x":1}]}',
      },
      { note: 'when escaped', header: '{"alg":"ES256","\\u0061lg":"HS256"}' },
      {
        note: 'with an escaped quote',
        header: '{"alg":"ES256","\\"":1,"\\u0022":2}',
      },
      {
        note: 'with whitespace before ":"',
        header: '{"alg":"ES256", "alg" \n:"x"}',
      },
      {
        note: 'named "__proto__"',
        header: '{"alg":"ES256","__proto__":1,"__proto__":2}',
      },
    ])('rejects duplicate member names $note', ({ header }) => {
      expectJwsInvalid(() => parseCompactJws(compactJws(header, payload)))
    })
  })

  describe('header parameters', () => {
    test.each([
      { note: 'no "alg"', header: { typ: 'JWT' } },
      { note: 'an empty "alg"', header: { alg: '' } },
      { note: 'a numeric "alg"', header: { alg: 256 } },
      { note: 'a null "alg"', header: { alg: null } },
      { note: 'a numeric "typ"', header: { alg: 'ES256', typ: 1 } },
      { note: 'a null "typ"', header: { alg: 'ES256', typ: null } },
      { note: 'a numeric "kid"', header: { alg: 'ES256', kid: 1 } },
      { note: 'an empty "kid"', header: { alg: 'ES256', kid: '' } },
      { note: 'a numeric "cty"', header: { alg: 'ES256', cty: 1 } },
      { note: 'a string "crit"', header: { alg: 'ES256', crit: 'exp' } },
      { note: 'an empty "crit"', header: { alg: 'ES256', crit: [] } },
      { note: 'a numeric "crit" entry', header: { alg: 'ES256', crit: [1] } },
      { note: 'an empty "crit" entry', header: { alg: 'ES256', crit: [''] } },
      {
        note: 'a duplicate "crit" entry',
        header: { alg: 'ES256', crit: ['exp', 'exp'], exp: 1 },
      },
      { note: 'a string "jwk"', header: { alg: 'ES256', jwk: 'key' } },
      { note: 'an array "jwk"', header: { alg: 'ES256', jwk: [] } },
      { note: 'a null "jwk"', header: { alg: 'ES256', jwk: null } },
    ])('rejects $note', ({ header }) => {
      expectJwsInvalid(() => parseCompactJws(compactJws(header, payload)))
    })

    it('checks "crit" in linear time', () => {
      // A quadratic duplicate check takes seconds on 100,000 entries
      const crit = Array.from({ length: 100_000 }, (_, i) => i.toString(36))
      const maxLength = 2_000_000

      const start = performance.now()
      const jws = parseCompactJws(compactJws({ alg: 'ES256', crit }, payload), {
        maxLength,
      })
      expectJwsInvalid(() =>
        parseCompactJws(
          compactJws({ alg: 'ES256', crit: [...crit, crit[0]] }, payload),
          { maxLength },
        ),
      )
      expect(performance.now() - start).toBeLessThan(1000)

      expect(jws.header.crit).toHaveLength(crit.length)
    })

    it('applies no policy', () => {
      const header = {
        alg: 'none',
        crit: ['b64'],
        b64: false,
        jku: 'https://example.com',
        cty: 'JWT',
      }
      expect(parseCompactJws(compactJws(header, payload)).header).toEqual(
        header,
      )
    })
  })

  describe('nesting', () => {
    it('parses a 32 KiB token nesting 12,000 levels', () => {
      const depth = 12_000
      const header = `{"alg":"ES256","x":${'['.repeat(depth)}${']'.repeat(depth)}}`
      const token = compactJws(header, payload)
      expect(token.length).toBeLessThanOrEqual(DEFAULT_MAX_JWS_LENGTH)
      expect(token.length).toBeGreaterThan(32_000)

      expect(parseCompactJws(token).header.alg).toBe('ES256')
    })

    it('reports a 12,000-level token as a JwtVerifyError, never a RangeError', () => {
      const depth = 12_000
      const nested = `{"x":${'['.repeat(depth)}${']'.repeat(depth)}}`

      // No "alg"
      expect(
        thrown(() => parseCompactJws(compactJws(nested, payload))),
      ).toBeInstanceOf(JwsInvalidError)
      // Not an object
      expect(
        thrown(() =>
          decodeJwsPayload(
            parseCompactJws(
              compactJws(header, `${'['.repeat(depth)}${']'.repeat(depth)}`),
            ),
          ),
        ),
      ).toBeInstanceOf(JwtInvalidError)
      // Valid
      expect(
        decodeJwsPayload(parseCompactJws(compactJws(header, nested))),
      ).toHaveProperty('x')
    })

    it('rejects a duplicate member nested 3,900 objects deep', () => {
      const depth = 3_900
      const header = `{"alg":"ES256","x":${'{"a":'.repeat(depth)}{"b":1,"b":2}${'}'.repeat(depth)}}`
      const token = compactJws(header, payload)
      expect(token.length).toBeLessThanOrEqual(DEFAULT_MAX_JWS_LENGTH)

      expectJwsInvalid(() => parseCompactJws(token))
    })
  })

  it('never echoes the token in its messages', () => {
    const secret = 'S3CR3T'
    for (const token of [
      compactJws(`{"alg":"${secret}"`, payload),
      compactJws(bytes(`{"alg":"${secret}`, 0xff, '"}'), payload),
      compactJws({ alg: 'ES256', kid: { secret } }, payload),
      `${secret}=.${p}.${SIGNATURE}`,
    ]) {
      const err = thrown(() => parseCompactJws(token))
      assert(err instanceof JwsInvalidError)
      expect(err.message).not.toContain(secret)
      expect(JSON.stringify(err)).not.toContain(secret)
    }
  })
})

describe(decodeJwsPayload, () => {
  const decode = (payload: unknown) =>
    decodeJwsPayload(parseCompactJws(compactJws(header, payload)))

  it('decodes a JSON object', () => {
    expect(decode({ a: 1, b: { c: [1, 'é'] } })).toEqual({
      a: 1,
      b: { c: [1, 'é'] },
    })
  })

  it('decodes numbers out of the NumericDate range', () => {
    // Claims validation rejects them
    expect(decode('{"exp":1e400,"nbf":-1e400,"iat":-0}')).toEqual({
      exp: Infinity,
      nbf: -Infinity,
      iat: -0,
    })
  })

  test.each([
    {
      note: 'invalid UTF-8',
      payload: bytes('{"a":"', 0xff, '"}'),
      cause: TypeError,
    },
    {
      note: 'a byte order mark',
      payload: bytes(...BOM, '{}'),
      cause: TypeError,
    },
    { note: 'invalid JSON', payload: '{"a":', cause: SyntaxError },
    { note: 'an array', payload: '[]' },
    { note: 'a string', payload: '"a"' },
    { note: 'null', payload: 'null' },
    { note: 'duplicate members', payload: '{"exp":1,"exp":2}' },
    {
      note: 'nested duplicate members',
      payload: '{"cnf":{"jkt":"a","jkt":"b"}}',
    },
  ])('rejects $note', ({ payload, cause }) => {
    const err = thrown(() => decode(payload))
    assert(err instanceof JwtInvalidError)
    if (cause) expect(err.cause).toBeInstanceOf(cause)
  })

  it('rejects a payload that is not canonical base64url', () => {
    expect(() => decodeJwsPayload({ payloadB64: 'e30=' })).toThrow(
      JwtInvalidError,
    )
  })

  it('decodes a payload nesting 3,900 objects', () => {
    const depth = 3_900
    const payload = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
    const token = compactJws(header, payload)
    expect(token.length).toBeLessThanOrEqual(DEFAULT_MAX_JWS_LENGTH)

    expect(decodeJwsPayload(parseCompactJws(token))).toHaveProperty('a')
  })
})

describe(hasDuplicateMemberNames, () => {
  test.each([
    { note: 'an empty object', json: '{}', expected: false },
    { note: 'distinct names', json: '{"a":1,"b":2}', expected: false },
    { note: 'a duplicate', json: '{"a":1,"a":2}', expected: true },
    { note: 'case-distinct names', json: '{"a":1,"A":2}', expected: false },
    {
      note: 'a name equal to a value',
      json: '{"a":"b","b":"a"}',
      expected: false,
    },
    { note: 'equal values', json: '{"a":"x","b":"x"}', expected: false },
    {
      note: 'equal names in sibling objects of an array',
      json: '[{"a":1},{"a":1}]',
      expected: false,
    },
    {
      note: 'equal strings in an array',
      json: '{"a":["a","a"]}',
      expected: false,
    },
    {
      note: 'a duplicate after a nested object',
      json: '{"a":{"b":1},"a":2}',
      expected: true,
    },
    {
      note: 'a duplicate after a nested array',
      json: '{"a":[{"a":1}],"a":2}',
      expected: true,
    },
    {
      note: 'an escaped duplicate',
      json: '{"\\u00e9":1,"é":2}',
      expected: true,
    },
    {
      note: 'distinct escaped backslashes',
      json: '{"\\\\":1,"\\\\\\\\":2}',
      expected: false,
    },
    {
      note: 'an escaped quote before ":"',
      json: '{"a\\":":1,"a":2}',
      expected: false,
    },
    {
      note: 'an escaped surrogate pair',
      json: '{"😀":1,"\\ud83d\\ude00":2}',
      expected: true,
    },
  ])('$note', ({ json, expected }) => {
    JSON.parse(json) // The scanner only reads JSON that parses
    expect(hasDuplicateMemberNames(json)).toBe(expected)
  })
})

describe(encodeCompactJws, () => {
  const sign = vi.fn(async (input: Uint8Array) =>
    new Uint8Array(32).fill(input.length & 255),
  )

  it('builds a compact JWS that parses back', async () => {
    sign.mockClear()
    const payload = { iss: 'https://example.com', name: 'Zoë 😀', exp: 2 }
    const token = await encodeCompactJws(
      { alg: 'HS256', typ: 'JWT' },
      payload,
      sign,
    )

    const jws = parseCompactJws(token)
    expect(jws.header).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(decodeJwsPayload(jws)).toEqual(payload)

    expect(sign).toHaveBeenCalledOnce()
    expect(sign.mock.calls[0][0]).toEqual(jws.signingInput)
    expect(Buffer.from(jws.signature)).toEqual(
      Buffer.alloc(32, jws.signingInput.length & 255),
    )
  })

  it('signs fractional NumericDates unchanged', async () => {
    const payload = { exp: 1.5, iat: 0.25, nbf: 253402300799.5 }
    const token = await encodeCompactJws({ alg: 'HS256' }, payload, sign)
    expect(decodeJwsPayload(parseCompactJws(token))).toEqual(payload)
  })

  it('drops undefined members', async () => {
    const token = await encodeCompactJws(
      { alg: 'HS256', kid: undefined },
      { exp: undefined, a: 1 },
      sign,
    )
    const jws = parseCompactJws(token)
    expect(jws.header).toEqual({ alg: 'HS256' })
    expect(decodeJwsPayload(jws)).toEqual({ a: 1 })
  })

  test.each(['exp', 'iat', 'nbf'])(
    'rejects an invalid "%s" before signing',
    async (claim) => {
      for (const value of [
        -1,
        -Infinity,
        253402300800,
        Infinity,
        NaN,
        '123',
        null,
        new Date(0),
      ]) {
        sign.mockClear()
        await expect(
          encodeCompactJws({ alg: 'HS256' }, { [claim]: value }, sign),
        ).rejects.toThrow(JwtCreateError)
        expect(sign).not.toHaveBeenCalled()
      }
    },
  )

  test.each([
    {
      note: 'a "toJSON" that adds an invalid "exp"',
      payload: { toJSON: () => ({ exp: -1 }) },
    },
    {
      note: 'a "toJSON" that replaces a valid "iat"',
      payload: { iat: 1, toJSON: () => ({ iat: 253402300800 }) },
    },
    {
      note: 'a member whose "toJSON" makes "nbf" a string',
      payload: { nbf: { toJSON: () => '1' } },
    },
  ])('checks the NumericDates that are signed: $note', async ({ payload }) => {
    sign.mockClear()
    await expect(
      encodeCompactJws({ alg: 'HS256' }, payload, sign),
    ).rejects.toThrow(JwtCreateError)
    expect(sign).not.toHaveBeenCalled()
  })

  it('ignores NumericDates that are not signed', async () => {
    const payload = Object.assign(Object.create({ exp: -1 }), {
      iat: -1,
      toJSON: () => ({ iat: 1 }),
    })
    const token = await encodeCompactJws({ alg: 'HS256' }, payload, sign)
    expect(decodeJwsPayload(parseCompactJws(token))).toEqual({ iat: 1 })
  })

  test.each([
    { note: 'no "alg"', header: {} },
    { note: 'an empty "alg"', header: { alg: '' } },
    { note: 'an empty "kid"', header: { alg: 'HS256', kid: '' } },
    { note: 'a numeric "typ"', header: { alg: 'HS256', typ: 1 } },
    { note: 'an empty "crit"', header: { alg: 'HS256', crit: [] } },
    { note: 'an array', header: [] },
  ])('rejects a header with $note', async ({ header }) => {
    await expect(
      encodeCompactJws(header as { alg: string }, {}, sign),
    ).rejects.toThrow(JwtCreateError)
  })

  test.each([
    { note: 'an array', payload: [] },
    { note: 'null', payload: null },
    { note: 'a toJSON() returning a string', payload: { toJSON: () => 'x' } },
  ])('rejects a payload that is $note', async ({ payload }) => {
    await expect(
      encodeCompactJws(
        { alg: 'HS256' },
        payload as unknown as Record<string, unknown>,
        sign,
      ),
    ).rejects.toThrow(JwtCreateError)
  })

  it('rejects a payload that is not JSON, with a cause', async () => {
    const payload: Record<string, unknown> = {}
    payload.self = payload
    await expect(
      encodeCompactJws({ alg: 'HS256' }, payload, sign),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwtCreateError)
      expect(err.cause).toBeInstanceOf(TypeError)
      return true
    })
  })

  it('wraps a platform failure in JwtCreateError', async () => {
    const cause = new Error('platform failure')
    await expect(
      encodeCompactJws({ alg: 'HS256' }, {}, () => {
        throw cause
      }),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwtCreateError)
      expect(err.cause).toBe(cause)
      return true
    })
  })

  it('lets a JoseError through', async () => {
    const error = new JwkError()
    await expect(
      encodeCompactJws({ alg: 'HS256' }, {}, async () => {
        throw error
      }),
    ).rejects.toBe(error)
  })

  it('rejects a signature that is not bytes', async () => {
    await expect(
      encodeCompactJws(
        { alg: 'HS256' },
        {},
        () => 'signature' as unknown as Uint8Array,
      ),
    ).rejects.toThrow(JwtCreateError)
  })
})

it('reports every token-stage failure as a JwtVerifyError', () => {
  for (const token of [
    compactJws(bytes(0xff), payload),
    compactJws('{', payload),
    compactJws(header, bytes(0xff)),
    compactJws(header, '{'),
  ]) {
    expect(
      thrown(() => decodeJwsPayload(parseCompactJws(token))),
    ).toBeInstanceOf(JwtVerifyError)
  }
})
