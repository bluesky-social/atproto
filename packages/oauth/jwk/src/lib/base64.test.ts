import { describe, expect, it, test } from 'vitest'
import {
  decodeBase64,
  decodeBase64Native,
  decodeBase64Ponyfill,
} from './base64.js'

// Every length modulo 3, and bytes that encode to "+" and "/" in base64 ("-"
// and "_" in base64url), where the two alphabets differ.
const samples = [
  [],
  [0xfb],
  [0xfb, 0xff],
  [0xfb, 0xff, 0xbf],
  [0x00, 0x4d, 0x61, 0x6e, 0xfb, 0xff, 0xbf],
].map((bytes) => {
  const buffer = Buffer.from(bytes)
  const base64 = buffer.toString('base64')
  const base64url = buffer.toString('base64url') // never padded
  const padding = base64.match(/=*$/)![0]
  return {
    bytes: new Uint8Array(bytes),
    padding,
    base64,
    base64Unpadded: base64.slice(0, base64.length - padding.length),
    base64url,
    base64urlPadded: `${base64url}${padding}`,
  }
})
const paddedSamples = samples.filter((s) => s.padding)

// Rejected by both Uint8Array.fromBase64() and atob(), with either alphabet.
// (multiformats, used before, stripped any number of trailing "=".)
const invalidPadding = [
  { note: 'a single "=" where two are needed', b64: 'AA=' },
  { note: 'padding after a single character', b64: 'A==' },
  { note: 'three "=" after two characters', b64: 'AA===' },
  { note: 'two "=" after three characters', b64: 'AAA==' },
  { note: 'padding a complete quantum', b64: 'AAAA=' },
  { note: 'two "=" padding a complete quantum', b64: 'AAAA==' },
  { note: '"=" inside a quantum', b64: 'AA=A' },
  { note: 'data after padding', b64: 'AA==AA' },
  { note: 'padding only', b64: '==' },
]

// Uint8Array.fromBase64() ships with Node 26: before that, only the ponyfill
// can be tested.
describe.skipIf(!decodeBase64Native)('decodeBase64Native', () => {
  testDecodeBase64((b64, alphabet) => decodeBase64Native!(b64, alphabet))
})

describe(decodeBase64Ponyfill, () => {
  testDecodeBase64(decodeBase64Ponyfill)
})

describe(decodeBase64, () => {
  testDecodeBase64(decodeBase64)

  // Unlike the native and ponyfill implementations
  test.each(['base64', 'base64url'] as const)(
    'rejects whitespace (%s)',
    (alphabet) => {
      for (const b64 of [' AAAA', 'AA AA', 'AAAA\n', '\tAAAA', 'AA\r\nAA']) {
        expect(() => decodeBase64(b64, alphabet)).toThrow(SyntaxError)
      }
    },
  )
})

function testDecodeBase64(decodeBase64: typeof decodeBase64Ponyfill) {
  test.each(samples)('base64 $base64', ({ bytes, base64 }) => {
    expect(decodeBase64(base64)).toStrictEqual(bytes)
    expect(decodeBase64(base64, 'base64')).toStrictEqual(bytes)
  })

  test.each(paddedSamples)(
    'base64 without padding $base64Unpadded',
    ({ bytes, base64Unpadded }) => {
      expect(decodeBase64(base64Unpadded)).toStrictEqual(bytes)
    },
  )

  test.each(samples)('base64url $base64url', ({ bytes, base64url }) => {
    expect(decodeBase64(base64url, 'base64url')).toStrictEqual(bytes)
  })

  test.each(paddedSamples)(
    'base64url with padding $base64urlPadded',
    ({ bytes, base64urlPadded }) => {
      expect(decodeBase64(base64urlPadded, 'base64url')).toStrictEqual(bytes)
    },
  )

  test.each(invalidPadding)('rejects $note ($b64)', ({ b64 }) => {
    expect(() => decodeBase64(b64, 'base64')).toThrow()
    expect(() => decodeBase64(b64, 'base64url')).toThrow()
  })

  it('defaults to the base64 alphabet', () => {
    expect(() => decodeBase64('-_-_')).toThrow()
  })

  it('rejects base64url characters in base64', () => {
    expect(() => decodeBase64('-_-_', 'base64')).toThrow()
  })

  it('rejects base64 characters in base64url', () => {
    expect(() => decodeBase64('+/+/', 'base64url')).toThrow()
    expect(() => decodeBase64('AA+A', 'base64url')).toThrow()
    expect(() => decodeBase64('AA/A', 'base64url')).toThrow()
  })

  test.each(['base64', 'base64url'] as const)(
    'rejects invalid characters (%s)',
    (alphabet) => {
      expect(() => decodeBase64('AA!A', alphabet)).toThrow()
      expect(() => decodeBase64('AA.A', alphabet)).toThrow()
    },
  )

  test.each(['base64', 'base64url'] as const)(
    'rejects a truncated quantum (%s)',
    (alphabet) => {
      expect(() => decodeBase64('A', alphabet)).toThrow()
      expect(() => decodeBase64('AAAAA', alphabet)).toThrow()
    },
  )
}
