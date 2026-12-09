// @NOTE Never re-export @atproto/jwk, nor export a name it exports: a package
// may star-export both.

export {
  type GenerateKeyOptions,
  type ImportKeyOptions,
  type WebcryptoKeyInput,
  generateKey,
  importKey,
  importPublicJwk,
  jwkPlatform,
} from './platform.js'
export { getSupportedAlgorithms } from './supports.js'
export { WebcryptoKey, WebcryptoKeyPairKey } from './webcrypto-key.js'
