// @NOTE Pure JS: Uint8Array.fromBase64() is not available before Node 26, and
// its "loose" mode accepts padding and non-zero trailing bits.

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Value of each base64url character, indexed by char code; -1 for any other
// character below 128.
const VALUES = new Int8Array(128).fill(-1)
for (let i = 0; i < ALPHABET.length; i++) VALUES[ALPHABET.charCodeAt(i)] = i

function valueAt(value: string, index: number): number {
  const code = value.charCodeAt(index)
  return code < 128 ? VALUES[code] : -1
}

/**
 * Encodes bytes as unpadded base64url (RFC 7515 §2).
 */
export function base64urlEncode(bytes: Uint8Array): string {
  let result = ''
  const end = bytes.length - (bytes.length % 3)
  let i = 0
  for (; i < end; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    result +=
      ALPHABET[n >> 18] +
      ALPHABET[(n >> 12) & 63] +
      ALPHABET[(n >> 6) & 63] +
      ALPHABET[n & 63]
  }
  if (bytes.length - end === 1) {
    const n = bytes[i] << 16
    result += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63]
  } else if (bytes.length - end === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    result +=
      ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63]
  }
  return result
}

/**
 * Decodes canonical base64url (RFC 7515 §2): only `[A-Za-z0-9_-]`, no padding,
 * no whitespace, `length % 4 !== 1`, and the unused trailing bits are zero (a
 * MAY of RFC 4648 §3.5, enforced so that every byte sequence has exactly one
 * encoding).
 *
 * @returns `null` if `value` is not the canonical encoding of any bytes
 */
export function base64urlDecode(value: string): Uint8Array<ArrayBuffer> | null {
  const length = base64urlByteLength(value)
  if (length === null) return null

  const bytes = new Uint8Array(length)
  const end = value.length - (value.length % 4)
  let j = 0
  let i = 0
  for (; i < end; i += 4) {
    const n =
      (VALUES[value.charCodeAt(i)] << 18) |
      (VALUES[value.charCodeAt(i + 1)] << 12) |
      (VALUES[value.charCodeAt(i + 2)] << 6) |
      VALUES[value.charCodeAt(i + 3)]
    bytes[j++] = n >> 16
    bytes[j++] = (n >> 8) & 255
    bytes[j++] = n & 255
  }
  if (value.length - end >= 2) {
    const n =
      (VALUES[value.charCodeAt(i)] << 18) |
      (VALUES[value.charCodeAt(i + 1)] << 12) |
      (value.length - end === 3 ? VALUES[value.charCodeAt(i + 2)] << 6 : 0)
    bytes[j++] = n >> 16
    if (value.length - end === 3) bytes[j++] = (n >> 8) & 255
  }
  return bytes
}

/**
 * The number of bytes `value` encodes, without decoding it.
 *
 * @returns `null` if `value` is not canonical base64url (see
 * {@link base64urlDecode}), or not a string
 */
export function base64urlByteLength(value: string): number | null {
  // @NOTE Untyped callers pass JSON values: `(123).length` would be undefined
  if (typeof value !== 'string') return null

  const remainder = value.length % 4
  if (remainder === 1) return null

  for (let i = 0; i < value.length; i++) {
    if (valueAt(value, i) === -1) return null
  }

  // The last character of a partial quantum carries 4 (2 characters) or 2 (3
  // characters) bits that are not part of the bytes: they must be zero.
  if (remainder === 2 && (valueAt(value, value.length - 1) & 0b1111) !== 0) {
    return null
  }
  if (remainder === 3 && (valueAt(value, value.length - 1) & 0b11) !== 0) {
    return null
  }

  return Math.floor((value.length * 3) / 4)
}

/**
 * The first byte `value` encodes, for a value known to be canonical base64url
 * of at least one byte.
 */
export function base64urlFirstByte(value: string): number {
  return (valueAt(value, 0) << 2) | (valueAt(value, 1) >> 4)
}
