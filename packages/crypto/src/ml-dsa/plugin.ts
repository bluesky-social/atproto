import type { DidKeyPlugin } from '../types.js'
import { checkPubkeyLength } from './encoding.js'
import { ML_DSA_MAX_BASE58_KEY_LENGTH, verifyDidSig } from './operations.js'
import {
  ML_DSA_44_PARAMS,
  ML_DSA_65_PARAMS,
  ML_DSA_87_PARAMS,
  type MlDsaParams,
} from './params.js'

const mlDsaPlugin = (params: MlDsaParams): DidKeyPlugin => ({
  prefix: params.prefix,
  jwtAlg: params.jwtAlg,
  maxBase58KeyLength: ML_DSA_MAX_BASE58_KEY_LENGTH,
  verifySignature: (did, data, sig) => verifyDidSig(params, did, data, sig),

  compressPubkey: (pubkey) => checkPubkeyLength(params, pubkey),
  decompressPubkey: (pubkey) => checkPubkeyLength(params, pubkey),
})

export const mlDsa44Plugin = mlDsaPlugin(ML_DSA_44_PARAMS)
export const mlDsa65Plugin = mlDsaPlugin(ML_DSA_65_PARAMS)
export const mlDsa87Plugin = mlDsaPlugin(ML_DSA_87_PARAMS)

/**
 * The ML-DSA plugins. They are not in the default plugin list, because ML-DSA
 * is not part of the atproto cryptography specification. Pass them to the
 * did:key helpers and `verifySignature` to accept ML-DSA keys.
 *
 * @example
 * ```ts
 * const plugins = [p256Plugin, secp256k1Plugin, ...mlDsaPlugins]
 * await verifySignature(didKey, data, sig, { plugins })
 * ```
 */
export const mlDsaPlugins = [mlDsa44Plugin, mlDsa65Plugin, mlDsa87Plugin]
