import { type KeyObject, createPrivateKey, createPublicKey } from 'node:crypto'
import { types } from 'node:util'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type JwsKey,
  base64urlDecode,
  base64urlEncode,
  isPrivateJwk,
  isSymmetricJwsAlgorithm,
} from '@atproto/jwk'
import { ALG_TABLE } from './algorithms.js'
import { isSupportedAlgorithm } from './capability.js'
import {
  type KeyObjects,
  NodeAsymmetricKey,
  NodeSecretKey,
} from './node-key.js'
import {
  createSecp256k1PrivateKey,
  createSecp256k1PublicKey,
} from './secp256k1.js'

/**
 * What {@link importKey} takes:
 * - a JWK (validated by the key), or a JWK as JSON;
 * - a PEM key: PKCS#8, SPKI or SEC1 ("EC PRIVATE KEY");
 * - a KeyObject: private, public or secret;
 * - an HMAC secret as bytes, with its algorithm ("raw-secret");
 * - a secp256k1 SEC1 point, 33 bytes (0x02, 0x03) or 65 bytes (0x04), or a
 *   32-byte scalar, 1 ≤ d < n, as bytes or hex ("secp256k1-public",
 *   "secp256k1-private"). Hybrid points (0x06, 0x07) are rejected.
 *
 * An object with a "format" and no "kty" is a raw format, which must carry
 * every member of its type.
 */
export type NodeKeyInput =
  | Jwk
  | (Readonly<Record<string, unknown>> & { readonly format?: undefined })
  | string
  | KeyObject
  | {
      readonly format: 'raw-secret'
      readonly key: Uint8Array
      readonly alg: 'HS256' | 'HS384' | 'HS512'
    }
  | { readonly format: 'secp256k1-public'; readonly key: Uint8Array | string }
  | { readonly format: 'secp256k1-private'; readonly key: Uint8Array | string }

export type ImportKeyOptions = {
  kid?: string
  /** Binds a JWK, PEM or KeyObject input; must agree with an alg the input already carries. */
  alg?: JwsAlgorithm
  /**
   * Accept a secret shorter than RFC 7518 §3.2 requires. Applies to every
   * secret input (oct JWK, raw-secret, secret KeyObject); the key must then be
   * bound to one HS alg. For legacy secrets only, until those are rejected
   * too.
   */
  allowShortSecret?: boolean
}

/**
 * Imports a key, synchronously: node:crypto has no asynchronous key import.
 * The key's KeyObjects are made once, here.
 *
 * A private JWK with a legacy "use" is read as if its "key_ops" were
 * `['sign']` (`['encrypt']` for "enc"), with a warning, once per process.
 *
 * @throws {JwkUnsupportedError} if node:crypto does not support the key's
 * algorithms on this runtime
 * @throws {JwkError} if the input is not a valid key, an HMAC secret is
 * shorter than its algorithm requires, or the options do not fit the input
 */
export function importKey(
  input: NodeKeyInput,
  options: ImportKeyOptions = {},
): JwsKey {
  if (typeof input === 'string') return importString(input, options)
  const kind = readInput(input)
  if (kind === undefined) throw new JwkError('Invalid key input')
  if (kind.type === 'key-object') {
    return importKeyObject(kind.keyObject, options)
  }
  if (kind.type === 'raw') return importRawKey(kind, options)
  return importJwk(input, options)
}

/**
 * Imports a key that must be public, e.g. a peer's: rejects any JWK for which
 * `isPrivateJwk()` is true (a secret included) before node:crypto sees it.
 * A caller holding peer input re-wraps the {@link JwkError} as a
 * `JwtVerifyError`, keeping it as `cause`.
 *
 * @throws {JwkUnsupportedError} if node:crypto does not support the key's
 * algorithms on this runtime
 * @throws {JwkError} if the input is not a valid public JWK, or not one for
 * `options.alg`
 */
export function importPublicJwk(
  jwk: unknown,
  options: { alg?: JwsAlgorithm } = {},
): JwsKey {
  const copy = jsonCopy(jwk)
  if (isPrivateJwk(copy)) {
    throw new JwkError('Expected a public JWK, got private key material')
  }
  return new NodeAsymmetricKey(bind(copy, { alg: options.alg }) as Jwk)
}

/** The members of a raw-format input, read once */
type RawInput = {
  readonly type: 'raw'
  readonly format: string
  readonly key: unknown
  readonly alg: unknown
}

type InputKind =
  | { readonly type: 'key-object'; readonly keyObject: KeyObject }
  | RawInput
  | { readonly type: 'jwk' }

/**
 * What a non-string input is, or `undefined` if it is not an object.
 *
 * @throws {JwkError} if reading the input throws (a getter, a proxy)
 */
function readInput(input: unknown): InputKind | undefined {
  try {
    if (types.isKeyObject(input)) {
      return { type: 'key-object', keyObject: input }
    }
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return undefined
    }
    const { format, kty, key, alg } = input as Record<string, unknown>
    if (kty === undefined && typeof format === 'string') {
      return { type: 'raw', format, key, alg }
    }
    return { type: 'jwk' }
  } catch (cause) {
    throw new JwkError('Invalid key input', { cause })
  }
}

function importString(input: string, options: ImportKeyOptions): JwsKey {
  const text = input.trimStart()
  if (text.startsWith('{')) {
    let jwk: unknown
    try {
      jwk = JSON.parse(input)
    } catch (cause) {
      throw new JwkError('Invalid JWK JSON', { cause })
    }
    return importJwk(jwk, options)
  }
  if (text.startsWith('-----BEGIN ')) return importPem(text, options)
  throw new JwkError('Expected a JWK as JSON, or a PEM key')
}

const PEM_LABEL = /^-----BEGIN ([A-Z0-9 ]+)-----/

function importPem(pem: string, options: ImportKeyOptions): JwsKey {
  const create = pemImporter(PEM_LABEL.exec(pem)?.[1])
  let keyObject: KeyObject
  try {
    keyObject = create({ key: pem, format: 'pem' })
  } catch (cause) {
    throw new JwkError('Invalid PEM key', { cause })
  }
  return importKeyObject(keyObject, options)
}

type PemImporter = (input: { key: string; format: 'pem' }) => KeyObject

function pemImporter(label: string | undefined): PemImporter {
  switch (label) {
    case 'PRIVATE KEY': // PKCS#8
    case 'EC PRIVATE KEY': // SEC1
      return createPrivateKey
    case 'PUBLIC KEY': // SPKI
      return createPublicKey
    default:
      throw new JwkError('Unsupported PEM type: expected PKCS#8, SPKI or SEC1')
  }
}

function importKeyObject(
  keyObject: KeyObject,
  options: ImportKeyOptions,
): JwsKey {
  if (keyObject.type === 'secret') {
    return importSecret(
      exportKey(() => keyObject.export()),
      options,
    )
  }

  // Decided from the key type, before node:crypto exports the key
  const algorithms = keyObjectAlgorithms(keyObject)
  if (algorithms.length === 0) {
    throw new JwkUnsupportedError('Unsupported key type')
  }
  if (!algorithms.every(isSupportedAlgorithm)) {
    throw new JwkUnsupportedError(
      'Algorithm not supported by node:crypto on this runtime',
    )
  }

  const jwk = exportKey(() => keyObject.export({ format: 'jwk' }))
  const keyObjects: KeyObjects =
    keyObject.type === 'private'
      ? { privateKey: keyObject }
      : { publicKey: keyObject }
  return new NodeAsymmetricKey(bind(jwk, options) as Jwk, keyObjects)
}

/**
 * The algorithms of an asymmetric KeyObject: those of ALG_TABLE for its key
 * type and, for EC, its curve.
 */
function keyObjectAlgorithms(keyObject: KeyObject): JwsAlgorithm[] {
  const keyType: string | undefined = keyObject.asymmetricKeyType
  const namedCurve = keyObject.asymmetricKeyDetails?.namedCurve
  return JWS_ALGORITHMS.filter(
    (alg) =>
      ALG_TABLE[alg].keyType === keyType &&
      ALG_TABLE[alg].namedCurve === namedCurve,
  )
}

function importRawKey(
  { format, key, alg }: RawInput,
  options: ImportKeyOptions,
): JwsKey {
  switch (format) {
    case 'raw-secret': {
      if (!types.isUint8Array(key)) {
        throw new JwkError('Expected the secret as bytes')
      }
      if (typeof alg !== 'string' || !isSymmetricJwsAlgorithm(alg)) {
        throw new JwkError('Expected an HMAC "alg" (Algorithm)')
      }
      return importJwk({ kty: 'oct', k: base64urlEncode(key), alg }, options)
    }
    // @NOTE The secp256k1 functions check the type of "key"
    case 'secp256k1-public': {
      const keyObject = createSecp256k1PublicKey(key as Uint8Array | string)
      const jwk = exportKey(() => keyObject.export({ format: 'jwk' }))
      return new NodeAsymmetricKey(
        bind({ ...jwk, alg: 'ES256K' }, options) as Jwk,
        { publicKey: keyObject },
      )
    }
    case 'secp256k1-private': {
      const keyObject = createSecp256k1PrivateKey(key as Uint8Array | string)
      const jwk = exportKey(() => keyObject.export({ format: 'jwk' }))
      return new NodeAsymmetricKey(
        bind({ ...jwk, alg: 'ES256K' }, options) as Jwk,
        { privateKey: keyObject },
      )
    }
    default:
      throw new JwkError('Unsupported key format')
  }
}

function importSecret(secret: Uint8Array, options: ImportKeyOptions): JwsKey {
  return importJwk({ kty: 'oct', k: base64urlEncode(secret) }, options)
}

function importJwk(input: unknown, options: ImportKeyOptions): JwsKey {
  const jwk = bind(jsonCopy(input), options)

  // Legacy private JWKs (e.g. stored by older clients) may carry "use"
  if (jwk.use != null && isPrivateJwk(jwk)) {
    warnLegacyUse()
    jwk.key_ops ??= jwk.use === 'sig' ? ['sign'] : ['encrypt']
    delete jwk.use
  }

  if (jwk.kty === 'oct') {
    if (options.allowShortSecret !== true) assertSecretLength(jwk)
    return new NodeSecretKey(jwk as Jwk)
  }
  return new NodeAsymmetricKey(jwk as Jwk)
}

/**
 * RFC 7518 §3.2: a secret bound to an HS alg is at least as long as its hash.
 * An alg-less secret is only usable with the algorithms its length allows,
 * which the key itself checks.
 */
function assertSecretLength(jwk: Record<string, unknown>): void {
  const { alg, k } = jwk
  if (typeof alg !== 'string' || !isSymmetricJwsAlgorithm(alg)) return
  if (typeof k !== 'string') return

  const length = base64urlDecode(k)?.length
  if (
    length !== undefined &&
    length < JWS_ALGORITHM_INFO[alg].minSecretLength!
  ) {
    throw new JwkError('HMAC secret shorter than its algorithm requires')
  }
}

/**
 * A copy of `jwk` with the "kid" and "alg" of `options`, which must agree with
 * those it has.
 */
function bind(
  jwk: Record<string, unknown>,
  { kid, alg }: { kid?: string; alg?: string },
): Record<string, unknown> {
  const result = { ...jwk }
  if (kid !== undefined) {
    if (result.kid !== undefined && result.kid !== kid) {
      throw new JwkError('"kid" option does not match the key')
    }
    result.kid = kid
  }
  if (alg !== undefined) {
    if (result.alg !== undefined && result.alg !== alg) {
      throw new JwkError('"alg" option does not match the key')
    }
    result.alg = alg
  }
  return result
}

/**
 * A copy of a JWK as JSON data, which nothing else holds a reference to.
 */
function jsonCopy(value: unknown): Record<string, unknown> {
  let copy: unknown
  try {
    copy = JSON.parse(JSON.stringify(value))
  } catch (cause) {
    throw new JwkError('Invalid JWK', { cause })
  }
  if (copy === null || typeof copy !== 'object' || Array.isArray(copy)) {
    throw new JwkError('Invalid JWK: expected an object')
  }
  return copy as Record<string, unknown>
}

function exportKey<T>(fn: () => T): T {
  try {
    return fn()
  } catch (cause) {
    throw new JwkError('Unable to export the key', { cause })
  }
}

let warnedLegacyUse = false

function warnLegacyUse(): void {
  if (warnedLegacyUse) return
  warnedLegacyUse = true
  process.emitWarning(
    'A private JWK with a "use" member is deprecated and will be rejected: replace "use" with "key_ops" (e.g. ["sign"]).',
    { code: 'ATPROTO_JWK_PRIVATE_USE' },
  )
}
