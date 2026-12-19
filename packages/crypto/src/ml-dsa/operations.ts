import { extractMultikey, extractPrefixedBytes, hasPrefix } from '../utils.js'
import { checkPubkeyLength } from './encoding.js'
import type { MlDsaParams } from './params.js'

// @NOTE an ML-DSA-87 multikey (2-byte prefix and 2592-byte key) is about 3543
// characters in base58btc
export const ML_DSA_MAX_BASE58_KEY_LENGTH = 3600

export const verifyDidSig = async (
  params: MlDsaParams,
  did: string,
  data: Uint8Array,
  sig: Uint8Array,
): Promise<boolean> => {
  const prefixedBytes = extractPrefixedBytes(
    extractMultikey(did),
    ML_DSA_MAX_BASE58_KEY_LENGTH,
  )
  if (!hasPrefix(prefixedBytes, params.prefix)) {
    throw new Error(`Not an ${params.jwtAlg} did:key: ${did}`)
  }
  const keyBytes = checkPubkeyLength(
    params,
    prefixedBytes.slice(params.prefix.length),
  )
  return verifySig(params, keyBytes, data, sig)
}

/**
 * Verifies a pure ML-DSA signature (FIPS 204 ML-DSA.Verify, empty context)
 * over `data`. A signature of the wrong length is invalid.
 */
export const verifySig = async (
  params: MlDsaParams,
  publicKey: Uint8Array,
  data: Uint8Array,
  sig: Uint8Array,
): Promise<boolean> => {
  if (sig.length !== params.signatureLength) {
    return false
  }
  return params.dsa.verify(sig, data, publicKey)
}
