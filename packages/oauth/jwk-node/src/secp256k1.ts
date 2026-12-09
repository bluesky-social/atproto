import { type KeyObject, createPrivateKey, createPublicKey } from 'node:crypto'
import { types } from 'node:util'
import { JwkError } from '@atproto/jwk'
import { assertSupportedAlgorithms } from './capability.js'

/** The order of the secp256k1 group */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const HALF_N = N >> 1n

// DER: SEQUENCE { SEQUENCE { id-ecPublicKey, secp256k1 }, BIT STRING { point } }
const SPKI_PREFIX: Readonly<Record<number, Uint8Array>> = Object.freeze({
  33: fromHex('3036301006072a8648ce3d020106052b8104000a032200'),
  65: fromHex('3056301006072a8648ce3d020106052b8104000a034200'),
})

// DER (RFC 5915): SEQUENCE { 1, OCTET STRING { d }, [0] { secp256k1 } }. node
// derives the public key.
const SEC1_PREFIX = fromHex('302e0201010420')
const SEC1_SUFFIX = fromHex('a00706052b8104000a')

/**
 * A secp256k1 public key from a SEC1 point: compressed (33 bytes, 0x02 or
 * 0x03) or uncompressed (65 bytes, 0x04). Hybrid points (0x06, 0x07) are
 * rejected. A string is the point in hex.
 *
 * A caller holding a point from a peer (e.g. a DID document) re-wraps the
 * {@link JwkError} as a `JwtVerifyError`, keeping it as `cause`.
 *
 * @throws {JwkUnsupportedError} if this runtime does not support ES256K
 * @throws {JwkError} if the point is not on the curve, or badly encoded
 */
export function createSecp256k1PublicKey(
  point: Uint8Array | string,
): KeyObject {
  assertSupportedAlgorithms(['ES256K'])

  const bytes = decodeKeyBytes(point, 'point')
  const prefix = SPKI_PREFIX[bytes.length]
  const format = bytes[0]
  if (
    prefix === undefined ||
    (bytes.length === 33 ? format !== 0x02 && format !== 0x03 : format !== 0x04)
  ) {
    throw new JwkError('Invalid secp256k1 public key encoding')
  }

  try {
    return createPublicKey({
      key: Buffer.concat([prefix, bytes]),
      format: 'der',
      type: 'spki',
    })
  } catch (cause) {
    throw new JwkError('Invalid secp256k1 public key', { cause })
  }
}

/**
 * A secp256k1 private key from its 32-byte scalar, 1 ≤ d < n. A string is the
 * scalar in hex.
 *
 * @throws {JwkUnsupportedError} if this runtime does not support ES256K
 * @throws {JwkError} if the scalar is out of range, or badly encoded
 */
export function createSecp256k1PrivateKey(
  scalar: Uint8Array | string,
): KeyObject {
  assertSupportedAlgorithms(['ES256K'])

  const bytes = decodeKeyBytes(scalar, 'scalar')
  if (bytes.length !== 32) {
    throw new JwkError('Invalid secp256k1 private key encoding')
  }
  const d = toBigInt(bytes)
  if (d < 1n || d >= N) {
    throw new JwkError('Invalid secp256k1 private key: out of range')
  }

  try {
    return createPrivateKey({
      key: Buffer.concat([SEC1_PREFIX, bytes, SEC1_SUFFIX]),
      format: 'der',
      type: 'sec1',
    })
  } catch (cause) {
    throw new JwkError('Invalid secp256k1 private key', { cause })
  }
}

/**
 * The low-S form of an ES256K signature (R || S, 64 bytes), or `null` if R or
 * S is not in [1, n - 1]: such a signature verifies with no key.
 */
export function toLowS(signature: Uint8Array): Uint8Array | null {
  if (signature.length !== 64) return null
  const r = toBigInt(signature.subarray(0, 32))
  const s = toBigInt(signature.subarray(32))
  if (r < 1n || r >= N || s < 1n || s >= N) return null
  if (s <= HALF_N) return signature

  const result = new Uint8Array(64)
  result.set(signature.subarray(0, 32))
  result.set(fromHex((N - s).toString(16).padStart(64, '0')), 32)
  return result
}

/**
 * Strict hex: an even number of hex digits and nothing else (unlike
 * `Buffer.from(value, 'hex')`, which stops at the first other character).
 *
 * @returns `null` if `value` is not hex
 */
export function decodeHex(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(value)) return null
  return fromHex(value)
}

function decodeKeyBytes(
  value: Uint8Array | string,
  name: 'point' | 'scalar',
): Uint8Array {
  // @NOTE Unlike instanceof, isUint8Array runs no proxy trap
  if (types.isUint8Array(value)) return value
  if (typeof value === 'string') {
    const bytes = decodeHex(value)
    if (bytes !== null) return bytes
  }
  throw new JwkError(`Expected the secp256k1 ${name} as bytes or hex`)
}

function fromHex(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, 'hex'))
}

function toBigInt(bytes: Uint8Array): bigint {
  return BigInt(
    `0x${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('hex') || '0'}`,
  )
}
