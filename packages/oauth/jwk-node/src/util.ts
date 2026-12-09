import {
  type JsonWebKey,
  type KeyObject,
  generateKeyPair,
  generateKeyPairSync,
} from 'node:crypto'
import type { AlgorithmEntry } from './algorithms.js'

export type KeyPair = { privateKey: KeyObject; publicKey: KeyObject }

// @NOTE @types/node 22 does not know the "ml-dsa-*" key types
const generateSync = generateKeyPairSync as (
  type: string,
  options: object,
) => KeyPair
const generate = generateKeyPair as (
  type: string,
  options: object,
  callback: (
    err: Error | null,
    publicKey: KeyObject,
    privateKey: KeyObject,
  ) => void,
) => void

/** A new key pair for an asymmetric algorithm (RSA: 2048 bits, e = 65537) */
export function generateKeyPairSyncFor(entry: AlgorithmEntry): KeyPair {
  return generateSync(entry.keyType, keyPairOptions(entry))
}

/** {@link generateKeyPairSyncFor}, on the libuv threadpool */
export function generateKeyPairFor(entry: AlgorithmEntry): Promise<KeyPair> {
  return new Promise((resolve, reject) => {
    generate(
      entry.keyType,
      keyPairOptions(entry),
      (err, publicKey, privateKey) => {
        if (err) reject(err)
        else resolve({ privateKey, publicKey })
      },
    )
  })
}

function keyPairOptions({ keyType, namedCurve }: AlgorithmEntry): object {
  if (keyType === 'rsa') return { modulusLength: 2048, publicExponent: 65537 }
  if (namedCurve !== undefined) return { namedCurve }
  return {}
}

const NODE_JWK_MEMBERS: Readonly<
  Record<
    string,
    readonly [
      publicMembers: readonly string[],
      privateMembers: readonly string[],
    ]
  >
> = Object.freeze({
  EC: [['kty', 'crv', 'x', 'y'], ['d']],
  OKP: [['kty', 'crv', 'x'], ['d']],
  RSA: [
    ['kty', 'n', 'e'],
    ['d', 'p', 'q', 'dp', 'dq', 'qi'],
  ],
  // node reads the ML-DSA parameter set from "alg"
  AKP: [['kty', 'alg', 'pub'], ['priv']],
})

/**
 * The members of an asymmetric JWK that node:crypto reads, for
 * `createPublicKey` or (with `withPrivate`) `createPrivateKey`.
 */
export function toNodeJwk(
  jwk: Readonly<Record<string, unknown>>,
  withPrivate: boolean,
): JsonWebKey {
  const [publicMembers, privateMembers] = NODE_JWK_MEMBERS[jwk.kty as string]
  const result: JsonWebKey = {}
  for (const name of publicMembers) result[name] = jwk[name]
  if (withPrivate) for (const name of privateMembers) result[name] = jwk[name]
  return result
}

/**
 * Calls the callback form of a node:crypto function, which runs on the libuv
 * threadpool, as a promise.
 */
export function onPool<T>(
  fn: (callback: (err: Error | null, result: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    fn((err, result) => {
      if (err) reject(err)
      else resolve(result)
    })
  })
}
