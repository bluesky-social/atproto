// @NOTE Both codecs are created lazily: Hermes (React Native) must not touch
// TextDecoder at module load, and may lack it or its "fatal" option.

let strictDecoder: ((bytes: Uint8Array) => string) | undefined
let encoder: TextEncoder | null | undefined

/**
 * Decodes UTF-8, rejecting malformed sequences (overlong encodings, surrogates,
 * code points above U+10FFFF, truncated sequences) and a leading byte order
 * mark.
 *
 * @throws {TypeError} if `bytes` is not strict UTF-8
 */
export function utf8DecodeStrict(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new TypeError('Unexpected byte order mark')
  }
  strictDecoder ??= createStrictDecoder()
  return strictDecoder(bytes)
}

function createStrictDecoder(): (bytes: Uint8Array) => string {
  if (typeof TextDecoder === 'function') {
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      try {
        // A decoder that ignores "fatal" turns this lone continuation byte into
        // U+FFFD instead of throwing.
        decoder.decode(new Uint8Array([0x80]))
      } catch {
        return (bytes) => decoder.decode(bytes)
      }
    } catch {
      // Unsupported options: use the pure JS decoder
    }
  }
  return utf8DecodeStrictJs
}

/**
 * Pure JS equivalent of `TextDecoder('utf-8', { fatal: true, ignoreBOM: true })`
 * (well-formed sequences per Unicode 15 Table 3-7).
 *
 * @throws {TypeError} if `bytes` is not well-formed UTF-8
 */
export function utf8DecodeStrictJs(bytes: Uint8Array): string {
  let result = ''
  const units: number[] = []

  for (let i = 0; i < bytes.length;) {
    const lead = bytes[i]
    if (lead < 0x80) {
      units.push(lead)
      i++
    } else {
      let length: number
      let lower = 0x80
      let upper = 0xbf
      let codePoint: number
      if (lead >= 0xc2 && lead <= 0xdf) {
        length = 2
        codePoint = lead & 0x1f
      } else if (lead >= 0xe0 && lead <= 0xef) {
        length = 3
        codePoint = lead & 0x0f
        if (lead === 0xe0) lower = 0xa0 // overlong
        if (lead === 0xed) upper = 0x9f // surrogates
      } else if (lead >= 0xf0 && lead <= 0xf4) {
        length = 4
        codePoint = lead & 0x07
        if (lead === 0xf0) lower = 0x90 // overlong
        if (lead === 0xf4) upper = 0x8f // above U+10FFFF
      } else {
        throw new TypeError('Invalid UTF-8')
      }

      if (i + length > bytes.length) throw new TypeError('Invalid UTF-8')
      for (let k = 1; k < length; k++) {
        const byte = bytes[i + k]
        if (byte < lower || byte > upper) throw new TypeError('Invalid UTF-8')
        codePoint = (codePoint << 6) | (byte & 0x3f)
        lower = 0x80
        upper = 0xbf
      }
      i += length

      if (codePoint >= 0x10000) {
        codePoint -= 0x10000
        units.push(0xd800 | (codePoint >> 10), 0xdc00 | (codePoint & 0x3ff))
      } else {
        units.push(codePoint)
      }
    }

    if (units.length >= 8192) {
      result += String.fromCharCode(...units)
      units.length = 0
    }
  }

  return result + String.fromCharCode(...units)
}

/**
 * Encodes a string as UTF-8 (a lone surrogate becomes U+FFFD, as with
 * TextEncoder).
 */
export function utf8Encode(value: string): Uint8Array<ArrayBuffer> {
  encoder ??= typeof TextEncoder === 'function' ? new TextEncoder() : null
  return encoder ? encoder.encode(value) : utf8EncodeJs(value)
}

export function utf8EncodeJs(value: string): Uint8Array<ArrayBuffer> {
  const bytes: number[] = []
  for (let i = 0; i < value.length; i++) {
    let codePoint = value.charCodeAt(i)
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      const next = value.charCodeAt(i + 1)
      if (codePoint <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00)
        i++
      } else {
        codePoint = 0xfffd
      }
    }

    if (codePoint < 0x80) {
      bytes.push(codePoint)
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f))
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      )
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      )
    }
  }
  return new Uint8Array(bytes)
}
