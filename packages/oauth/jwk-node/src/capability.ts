import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import {
  JWS_ALGORITHMS,
  JwkUnsupportedError,
  type JwsAlgorithm,
} from '@atproto/jwk'
import { ALG_TABLE, type AlgorithmEntry } from './algorithms.js'
import { generateKeyPairSyncFor, toNodeJwk } from './util.js'

const PROBE_INPUT = new TextEncoder().encode('@atproto/jwk-node probe')

let supportedAlgorithms: readonly JwsAlgorithm[] | undefined
let supportedSet: ReadonlySet<string> | undefined

/**
 * The JWS algorithms node:crypto supports on this runtime, in registry order.
 * HMAC and RSA are always present. Each EC curve, Ed25519 and each ML-DSA
 * level depend on the OpenSSL provider or the Node version (secp256k1 is
 * absent on Bun, Electron and FIPS builds, Ed25519 from some FIPS providers,
 * ML-DSA before Node 24.7): each is probed by generating, signing and verifying
 * once, on the first call. The probes emit no process warning.
 */
export function getSupportedAlgorithms(): readonly JwsAlgorithm[] {
  return (supportedAlgorithms ??= Object.freeze(probeAlgorithms()))
}

function probeAlgorithms(): JwsAlgorithm[] {
  // One probe per key type and curve: Ed25519 and EdDSA share theirs
  const available = new Map<string, boolean>()
  return JWS_ALGORITHMS.filter((alg) => {
    const entry = ALG_TABLE[alg]
    if (entry.keyType === 'secret' || entry.keyType === 'rsa') return true
    const id = `${entry.keyType} ${entry.namedCurve ?? ''}`
    let result = available.get(id)
    if (result === undefined) {
      result = probe(entry)
      available.set(id, result)
    }
    return result
  })
}

export function isSupportedAlgorithm(alg: string): alg is JwsAlgorithm {
  return (supportedSet ??= new Set(getSupportedAlgorithms())).has(alg)
}

/**
 * @throws {JwkUnsupportedError} unless every algorithm is supported, before
 * any node:crypto call is made for the key
 */
export function assertSupportedAlgorithms(
  algorithms: readonly JwsAlgorithm[],
): void {
  if (!algorithms.every(isSupportedAlgorithm)) {
    throw new JwkUnsupportedError(
      'Algorithm not supported by node:crypto on this runtime',
    )
  }
}

function probe(entry: AlgorithmEntry): boolean {
  // Everything a key of this type goes through: generation, JWK export and
  // import, signing and verifying.
  try {
    const { privateKey } = generateKeyPairSyncFor(entry)
    const jwk = privateKey.export({ format: 'jwk' })
    const signer = createPrivateKey({
      key: toNodeJwk(jwk, true),
      format: 'jwk',
    })
    const verifier = createPublicKey({
      key: toNodeJwk(jwk, false),
      format: 'jwk',
    })
    const options = entry.opts
    const signature = sign(entry.hash, PROBE_INPUT, { key: signer, ...options })
    return (
      verify(
        entry.hash,
        PROBE_INPUT,
        { key: verifier, ...options },
        signature,
      ) === true
    )
  } catch {
    return false
  }
}

let privateJwkImportChecked: boolean | undefined

/**
 * Whether importing a private EC or OKP JWK rejects a public key that does not
 * match the private one (Node ≥ 24.22 and 26, not 22). Detected once, by
 * importing a P-256 JWK with d = 2 and the base point (d = 1). It does not
 * tell about RSA, whose private exponents node:crypto never checks.
 */
export function privateJwkImportChecksPublicKey(): boolean {
  return (privateJwkImportChecked ??= !succeeds(() =>
    createPrivateKey({ key: MISMATCHED_P256_JWK, format: 'jwk' }),
  ))
}

const MISMATCHED_P256_JWK = Object.freeze({
  kty: 'EC',
  crv: 'P-256',
  x: 'axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY',
  y: 'T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU',
  d: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI',
})

let akpImportChecked: boolean | undefined

/**
 * Whether importing a private AKP (ML-DSA) JWK rejects a "pub" that does not
 * match its "priv" (Node 24.7 does not). Detected once, with a fresh key whose
 * "pub" has one bit flipped. `false` when ML-DSA is unavailable.
 */
export function akpImportChecksPublicKey(): boolean {
  return (akpImportChecked ??= probeAkpImport())
}

function probeAkpImport(): boolean {
  let jwk: { pub: string } & Record<string, unknown>
  try {
    const { privateKey } = generateKeyPairSyncFor(ALG_TABLE['ML-DSA-44'])
    jwk = privateKey.export({ format: 'jwk' }) as typeof jwk
  } catch {
    return false
  }
  const pub = Buffer.from(jwk.pub, 'base64url')
  pub[pub.length - 1] ^= 1
  return !succeeds(() =>
    createPrivateKey({
      key: { ...jwk, pub: pub.toString('base64url') },
      format: 'jwk',
    }),
  )
}

function succeeds(fn: () => unknown): boolean {
  try {
    fn()
    return true
  } catch {
    return false
  }
}
