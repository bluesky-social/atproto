import { JoseError, JwkError, type JwsHashAlgorithm } from '@atproto/jwk'
import { requireSubtleCrypto } from './supports.js'

/**
 * @throws {JwkError} if the digest fails
 */
export async function digest(
  hash: JwsHashAlgorithm,
  data: Uint8Array,
): Promise<Uint8Array> {
  try {
    const subtle = requireSubtleCrypto()
    // @NOTE WebCrypto rejects views of a SharedArrayBuffer
    const input =
      data.buffer instanceof ArrayBuffer
        ? (data as Uint8Array<ArrayBuffer>)
        : new Uint8Array(data)
    return new Uint8Array(await subtle.digest(digestAlgorithm(hash), input))
  } catch (cause) {
    if (cause instanceof JoseError) throw cause
    throw new JwkError('Unable to compute the digest', { cause })
  }
}

function digestAlgorithm(hash: JwsHashAlgorithm): string {
  switch (hash) {
    case 'sha256':
      return 'SHA-256'
    case 'sha384':
      return 'SHA-384'
    case 'sha512':
      return 'SHA-512'
    default:
      throw new JwkError('Unsupported hash algorithm')
  }
}
