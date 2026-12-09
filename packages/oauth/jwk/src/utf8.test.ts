import { afterEach, describe, expect, it, test, vi } from 'vitest'
import {
  utf8DecodeStrict,
  utf8DecodeStrictJs,
  utf8Encode,
  utf8EncodeJs,
} from './utf8.js'

const NativeTextDecoder = globalThis.TextDecoder
const native = new NativeTextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function nativeDecode(bytes: Uint8Array): string | null {
  try {
    return native.decode(bytes)
  } catch {
    return null
  }
}

function jsDecode(bytes: Uint8Array): string | null {
  try {
    return utf8DecodeStrictJs(bytes)
  } catch (err) {
    expect(err).toBeInstanceOf(TypeError)
    return null
  }
}

// Every boundary of Unicode 15 Table 3-7, and the sequences around them
const sequences = [
  [],
  [0x00],
  [0x7f],
  [0x80],
  [0xbf],
  [0xc0, 0x80],
  [0xc1, 0xbf],
  [0xc2, 0x80],
  [0xdf, 0xbf],
  [0xc2],
  [0xc2, 0x7f],
  [0xc2, 0xc0],
  [0xe0, 0x9f, 0x80],
  [0xe0, 0xa0, 0x80],
  [0xe1, 0x80, 0x80],
  [0xec, 0xbf, 0xbf],
  [0xed, 0x80, 0x80],
  [0xed, 0x9f, 0xbf],
  [0xed, 0xa0, 0x80],
  [0xed, 0xbf, 0xbf],
  [0xee, 0x80, 0x80],
  [0xef, 0xbf, 0xbf],
  [0xef, 0xbb, 0xbf],
  [0xe2, 0x82],
  [0xe2, 0x82, 0x7f],
  [0xf0, 0x8f, 0xbf, 0xbf],
  [0xf0, 0x90, 0x80, 0x80],
  [0xf1, 0x80, 0x80, 0x80],
  [0xf3, 0xbf, 0xbf, 0xbf],
  [0xf4, 0x80, 0x80, 0x80],
  [0xf4, 0x8f, 0xbf, 0xbf],
  [0xf4, 0x90, 0x80, 0x80],
  [0xf5, 0x80, 0x80, 0x80],
  [0xf8, 0x88, 0x80, 0x80, 0x80],
  [0xff],
  [0xf0, 0x90, 0x80],
  [0x61, 0xf0, 0x9f, 0x98, 0x80, 0x62],
].map((bytes) => ({
  note: bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ') || '(none)',
  bytes: new Uint8Array(bytes),
}))

describe(utf8DecodeStrictJs, () => {
  test.each(sequences)('$note', ({ bytes }) => {
    expect(jsDecode(bytes)).toBe(nativeDecode(bytes))
  })

  it('matches TextDecoder on random bytes', () => {
    let seed = 1
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed
    }
    for (let i = 0; i < 20_000; i++) {
      const bytes = new Uint8Array(1 + (random() % 8))
      for (let j = 0; j < bytes.length; j++) {
        // Mostly bytes of multi-byte sequences
        bytes[j] =
          random() % 4 === 0 ? random() & 0x7f : 0x80 | (random() % 128)
      }
      expect(jsDecode(bytes), String(bytes)).toBe(nativeDecode(bytes))
    }
  })

  it('decodes long inputs', () => {
    const text = 'aé€😀'.repeat(10_000)
    expect(utf8DecodeStrictJs(Buffer.from(text))).toBe(text)
  })
})

describe(utf8DecodeStrict, () => {
  it('rejects a byte order mark', () => {
    expect(() => utf8DecodeStrict(new Uint8Array([0xef, 0xbb, 0xbf]))).toThrow(
      TypeError,
    )
    // Elsewhere, U+FEFF is a character like any other
    expect(utf8DecodeStrict(new Uint8Array([0x61, 0xef, 0xbb, 0xbf]))).toBe(
      'a\ufeff',
    )
  })

  test.each(sequences)('$note', ({ bytes }) => {
    const expected = nativeDecode(bytes)
    if (expected === null || expected.startsWith('\ufeff')) {
      expect(() => utf8DecodeStrict(bytes)).toThrow(TypeError)
    } else {
      expect(utf8DecodeStrict(bytes)).toBe(expected)
    }
  })
})

describe('lazy decoder (Hermes)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  async function freshModule() {
    vi.resetModules()
    return import('./utf8.js')
  }

  it('does not touch TextDecoder at module load', async () => {
    const TextDecoderSpy = vi.fn()
    vi.stubGlobal('TextDecoder', TextDecoderSpy)
    await freshModule()
    expect(TextDecoderSpy).not.toHaveBeenCalled()
  })

  test.each([
    { note: 'no TextDecoder', TextDecoder: undefined },
    {
      note: 'a TextDecoder without "fatal"',
      TextDecoder: class {
        decode = (bytes: Uint8Array) => new NativeTextDecoder().decode(bytes)
      },
    },
    {
      note: 'a TextDecoder that rejects its options',
      TextDecoder: class {
        constructor() {
          throw new RangeError('unsupported')
        }
      },
    },
  ])('falls back to the JS decoder with $note', async ({ TextDecoder }) => {
    vi.stubGlobal('TextDecoder', TextDecoder)
    const { utf8DecodeStrict } = await freshModule()

    expect(utf8DecodeStrict(Buffer.from('é😀'))).toBe('é😀')
    expect(() => utf8DecodeStrict(new Uint8Array([0xff]))).toThrow(TypeError)
    expect(() => utf8DecodeStrict(new Uint8Array([0xed, 0xa0, 0x80]))).toThrow(
      TypeError,
    )
  })
})

describe(utf8Encode, () => {
  test.each([
    { note: 'ASCII', value: 'abc' },
    { note: 'two-byte', value: 'é' },
    { note: 'three-byte', value: '€' },
    { note: 'four-byte', value: '😀' },
    { note: 'a lone high surrogate', value: 'a\ud83db' },
    { note: 'a lone low surrogate', value: 'a\ude00b' },
    { note: 'a trailing high surrogate', value: 'a\ud83d' },
    { note: 'reversed surrogates', value: '\ude00\ud83d' },
  ])('$note', ({ value }) => {
    const expected = new TextEncoder().encode(value)
    expect(utf8Encode(value)).toEqual(expected)
    expect(utf8EncodeJs(value)).toEqual(expected)
  })
})
