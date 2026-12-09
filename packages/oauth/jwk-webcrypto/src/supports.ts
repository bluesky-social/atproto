import {
  JWS_ALGORITHMS,
  JwkUnsupportedError,
  type JwsAlgorithm,
} from '@atproto/jwk'
import {
  WEBCRYPTO_ALGORITHMS,
  type WebcryptoAlgorithmParams,
  generateKeyParams,
} from './webcrypto-algorithms.js'

/**
 * What a WebCrypto runtime without `SubtleCrypto.supports()` is assumed to
 * support (Node 22, and browsers at the time of writing): never ML-DSA, and
 * never ES256K, which WebCrypto does not define.
 */
export const PONYFILL_ALGORITHMS: readonly JwsAlgorithm[] = Object.freeze([
  'HS256',
  'HS384',
  'HS512',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'Ed25519',
  'EdDSA',
])

type SupportsOperation = 'sign' | 'verify' | 'importKey' | 'generateKey'

type Supports = (
  operation: SupportsOperation,
  algorithm: WebcryptoAlgorithmParams,
) => boolean

/**
 * `SubtleCrypto.supports()`, if the runtime has it (lib.dom does not declare
 * it). Each call is bound to `SubtleCrypto`, as an unbound one throws on some
 * Node versions, and a call that throws counts as "unsupported".
 */
function getNativeSupports(): Supports | undefined {
  const SubtleCryptoClass = (globalThis as { SubtleCrypto?: unknown })
    .SubtleCrypto
  const supports =
    SubtleCryptoClass != null
      ? (SubtleCryptoClass as { supports?: unknown }).supports
      : undefined
  if (typeof supports !== 'function') return undefined

  return (operation, algorithm) => {
    try {
      return supports.call(SubtleCryptoClass, operation, algorithm) === true
    } catch {
      return false
    }
  }
}

/**
 * The WebCrypto API (`crypto.subtle`), which insecure browser contexts and
 * some runtimes (e.g. Expo) lack.
 */
export function getSubtleCrypto(): SubtleCrypto | undefined {
  const subtle = (globalThis as { crypto?: { subtle?: unknown } }).crypto
    ?.subtle
  return subtle != null && typeof subtle === 'object'
    ? (subtle as SubtleCrypto)
    : undefined
}

/**
 * @throws {JwkUnsupportedError} if the runtime has no WebCrypto API
 */
export function requireSubtleCrypto(): SubtleCrypto {
  const subtle = getSubtleCrypto()
  if (!subtle) {
    throw new JwkUnsupportedError('WebCrypto (crypto.subtle) is not available')
  }
  return subtle
}

/**
 * The algorithms the runtime supports, in registry order, read from the
 * runtime on every call (see {@link getSupportedAlgorithms}). An algorithm is
 * supported if the runtime can sign and verify with it, import its keys and
 * generate them (which is what checks a curve).
 */
export function detectSupportedAlgorithms(): readonly JwsAlgorithm[] {
  if (!getSubtleCrypto()) return Object.freeze([])

  const supports = getNativeSupports()
  if (!supports) return PONYFILL_ALGORITHMS

  return Object.freeze(
    JWS_ALGORITHMS.filter((alg) => {
      const params = WEBCRYPTO_ALGORITHMS[alg]
      return (
        params !== undefined &&
        supports('sign', params.sign) &&
        supports('verify', params.sign) &&
        supports('importKey', params.key) &&
        supports('generateKey', generateKeyParams(alg)!)
      )
    }),
  )
}

let supportedAlgorithms: readonly JwsAlgorithm[] | undefined

/**
 * The JWS algorithms the runtime's WebCrypto API supports, in registry order:
 * as `SubtleCrypto.supports()` reports them, or the static
 * {@link PONYFILL_ALGORITHMS} where the runtime lacks it, or none without
 * `crypto.subtle` (insecure contexts, Expo). Read once, on first use.
 */
export function getSupportedAlgorithms(): readonly JwsAlgorithm[] {
  return (supportedAlgorithms ??= detectSupportedAlgorithms())
}

export function isSupportedAlgorithm(alg: string): alg is JwsAlgorithm {
  return (getSupportedAlgorithms() as readonly string[]).includes(alg)
}
