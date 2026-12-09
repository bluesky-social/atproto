import { describe, expect, it, test } from 'vitest'
import {
  base64urlByteLength,
  base64urlDecode,
  base64urlEncode,
  base64urlFirstByte,
} from './base64url.js'

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Every length modulo 3, and bytes that encode to "-" and "_", where base64url
// differs from base64.
const samples = [
  [],
  [0xfb],
  [0xfb, 0xff],
  [0xfb, 0xff, 0xbf],
  [0x00, 0x4d, 0x61, 0x6e, 0xfb, 0xff, 0xbf],
  Array.from({ length: 256 }, (_, i) => i),
].map((bytes) => ({
  bytes: new Uint8Array(bytes),
  encoded: Buffer.from(bytes).toString('base64url'),
}))

describe(base64urlEncode, () => {
  test.each(samples)('$encoded', ({ bytes, encoded }) => {
    expect(base64urlEncode(bytes)).toBe(encoded)
  })

  it('encodes every length like Buffer', () => {
    const bytes = new Uint8Array(4627).map((_, i) => (i * 7919) & 255)
    for (let length = 0; length <= bytes.length; length += 1 + (length >> 4)) {
      const slice = bytes.subarray(0, length)
      expect(base64urlEncode(slice)).toBe(
        Buffer.from(slice).toString('base64url'),
      )
    }
  })
})

describe(base64urlDecode, () => {
  test.each(samples)('$encoded', ({ bytes, encoded }) => {
    expect(base64urlDecode(encoded)).toStrictEqual(bytes)
  })

  it('decodes base64url-encoded JSON', () => {
    // '{"x":"<<??>>"}', whose encoding has both "_" and "-"
    const bytes = base64urlDecode('eyJ4IjoiPDw_Pz4-In0')
    expect(Buffer.from(bytes!).toString()).toBe('{"x":"<<??>>"}')
  })

  test.each([
    { note: 'padding', value: 'QQ==' },
    { note: 'a single "="', value: 'QUI=' },
    { note: 'padding after a complete quantum', value: 'QUJD=' },
    { note: '"=" inside a quantum', value: 'AA=A' },
    { note: 'data after padding', value: 'AA==AA' },
    { note: 'padding only', value: '==' },
    { note: 'non-zero trailing bits (2 characters)', value: 'QR' },
    { note: 'non-zero trailing bits (3 characters)', value: 'QUJ' },
    { note: 'a truncated quantum', value: 'A' },
    { note: 'a truncated quantum after a complete one', value: 'AAAAA' },
    { note: 'a leading space', value: ' AAAA' },
    { note: 'an inner space', value: 'AA AA' },
    { note: 'a trailing newline', value: 'AAAA\n' },
    { note: 'a tab', value: '\tAAAA' },
    { note: 'a CRLF', value: 'AA\r\nAA' },
    { note: 'the base64 alphabet', value: '+/+/' },
    { note: 'a "+"', value: 'AA+A' },
    { note: 'a "/"', value: 'AA/A' },
    { note: 'a "!"', value: 'AA!A' },
    { note: 'a "."', value: 'AA.A' },
    { note: 'a non-ASCII character', value: 'AAé' },
    { note: 'a character whose low byte is in the alphabet', value: 'AAŁA' },
    { note: 'a surrogate pair', value: 'AA\u{1f600}' },
  ])('rejects $note', ({ value }) => {
    expect(base64urlDecode(value)).toBeNull()
    expect(base64urlByteLength(value)).toBeNull()
  })

  it('decodes the empty string', () => {
    expect(base64urlDecode('')).toStrictEqual(new Uint8Array(0))
  })

  test.each([
    { note: 'a number', value: 123 },
    { note: 'zero', value: 0 },
    { note: 'a boolean', value: true },
    { note: 'an object', value: {} },
    { note: 'an object with a length', value: { length: 4 } },
    { note: 'an array', value: ['AAAA'] },
    { note: 'null', value: null },
    { note: 'undefined', value: undefined },
  ])('returns null for $note', ({ value }) => {
    expect(base64urlDecode(value as string)).toBeNull()
    expect(base64urlByteLength(value as string)).toBeNull()
  })

  // RFC 4648 §3.5: exactly one final character per value of the bits it
  // carries is canonical
  test.each([
    { note: '2 characters', prefix: 'Q', unusedBits: 4 },
    { note: '3 characters', prefix: 'QU', unusedBits: 2 },
    { note: '6 characters', prefix: 'QUJDR', unusedBits: 4 },
  ])('checks the unused bits of $note', ({ prefix, unusedBits }) => {
    for (let i = 0; i < ALPHABET.length; i++) {
      const value = `${prefix}${ALPHABET[i]}`
      if (i % (1 << unusedBits) === 0) {
        expect(base64urlDecode(value)).toStrictEqual(
          new Uint8Array(Buffer.from(value, 'base64url')),
        )
      } else {
        expect(base64urlDecode(value)).toBeNull()
      }
    }
  })

  it('round-trips random bytes', () => {
    for (let length = 0; length < 100; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length))
      expect(base64urlDecode(base64urlEncode(bytes))).toStrictEqual(bytes)
    }
  })
})

describe(base64urlByteLength, () => {
  test.each(samples)('$encoded', ({ bytes, encoded }) => {
    expect(base64urlByteLength(encoded)).toBe(bytes.length)
  })
})

describe(base64urlFirstByte, () => {
  test.each(samples.filter(({ bytes }) => bytes.length > 0))(
    '$encoded',
    ({ bytes, encoded }) => {
      expect(base64urlFirstByte(encoded)).toBe(bytes[0])
    },
  )
})
