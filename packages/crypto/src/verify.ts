import * as uint8arrays from 'uint8arrays'
import { parseDidKey } from './did.js'
import { plugins as defaultPlugins } from './plugins.js'
import type { DidKeyOptions, VerifyOptions } from './types.js'

export const verifySignature = (
  didKey: string,
  data: Uint8Array,
  sig: Uint8Array,
  opts?: VerifyOptions &
    DidKeyOptions & {
      jwtAlg?: string
    },
): Promise<boolean> => {
  const parsed = parseDidKey(didKey, opts)
  if (opts?.jwtAlg && opts.jwtAlg !== parsed.jwtAlg) {
    throw new Error(`Expected key alg ${opts.jwtAlg}, got ${parsed.jwtAlg}`)
  }
  const plugins = opts?.plugins ?? defaultPlugins
  const plugin = plugins.find((p) => p.jwtAlg === parsed.jwtAlg)
  if (!plugin) {
    throw new Error(`Unsupported signature alg: ${parsed.jwtAlg}`)
  }
  return plugin.verifySignature(didKey, data, sig, opts)
}

export const verifySignatureUtf8 = async (
  didKey: string,
  data: string,
  sig: string,
  opts?: VerifyOptions & DidKeyOptions,
): Promise<boolean> => {
  const dataBytes = uint8arrays.fromString(data, 'utf8')
  const sigBytes = uint8arrays.fromString(sig, 'base64url')
  return verifySignature(didKey, dataBytes, sigBytes, opts)
}
