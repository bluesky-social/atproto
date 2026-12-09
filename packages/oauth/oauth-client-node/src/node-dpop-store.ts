import { type Jwk, JwkError, type Key } from '@atproto/jwk'
import { type NodeKeyInput, importKey } from '@atproto/jwk-node'
import type { InternalStateData, Session } from '@atproto/oauth-client'
import type { SimpleStore } from '@atproto-labs/simple-store'

type ToDpopJwkValue<V extends { dpopKey: Key }> = Omit<V, 'dpopKey'> & {
  dpopJwk: Jwk
}

/**
 * Utility function that allows to simplify the store interface by exposing a
 * JWK (JSON) instead of a Key instance.
 */
export function toDpopKeyStore<
  K extends string,
  V extends { dpopKey: Key; dpopJwk?: never },
>(store: SimpleStore<K, ToDpopJwkValue<V>>): SimpleStore<K, V> {
  return {
    async set(sub: K, { dpopKey, ...data }: V) {
      const dpopJwk = dpopKey.privateJwk
      if (!dpopJwk) throw new Error('Private DPoP JWK is missing.')

      await store.set(sub, { ...data, dpopJwk })
    },

    async get(sub: K) {
      const result = await store.get(sub)
      if (!result) return undefined

      const { dpopJwk, ...data } = result
      const dpopKey = loadDpopKey(dpopJwk)
      return { ...data, dpopKey } as unknown as V
    },

    del: store.del.bind(store),
    clear: store.clear?.bind(store),
  }
}

export type NodeSavedState = ToDpopJwkValue<InternalStateData>
export type NodeSavedStateStore = SimpleStore<string, NodeSavedState>

export type NodeSavedSession = ToDpopJwkValue<Session>
export type NodeSavedSessionStore = SimpleStore<string, NodeSavedSession>

const DPOP_KEY_CACHE_SIZE = 1024

/**
 * Keys imported from stored DPoP JWKs, least recently used first. Sessions are
 * loaded on every request, and an import costs up to about a millisecond (RSA,
 * ES512). Keys are immutable, so every client in the process shares them.
 */
const dpopKeyCache = new Map<string, Key>()

/**
 * Imports the key from the cache key itself, so that the cache key determines
 * the key: a value that JSON does not represent (e.g. a `KeyObject`, which
 * serializes as `{}`) is rejected, and never mistaken for another one.
 *
 * @throws {JwkError} if the stored JWK is not a valid key
 * @throws {JwkUnsupportedError} if this runtime does not support the key
 */
function loadDpopKey(jwk: Jwk): Key {
  const cacheKey = canonicalJson(jwk)
  if (cacheKey === undefined) throw new JwkError('Invalid DPoP JWK')

  const cached = dpopKeyCache.get(cacheKey)
  if (cached) {
    dpopKeyCache.delete(cacheKey)
    dpopKeyCache.set(cacheKey, cached)
    return cached
  }

  const key = importKey(JSON.parse(cacheKey) as NodeKeyInput)
  dpopKeyCache.set(cacheKey, key)
  if (dpopKeyCache.size > DPOP_KEY_CACHE_SIZE) {
    dpopKeyCache.delete(dpopKeyCache.keys().next().value!)
  }
  return key
}

/**
 * JSON with the members of every object sorted, so that a JWK has one cache
 * key whatever the order its store returns its members in. `undefined` if
 * `JSON.stringify` yields nothing (e.g. `undefined`) or throws (a `BigInt`, a
 * cycle). Other values that are not JSON data serialize lossily, as
 * `JSON.stringify` does.
 */
function canonicalJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value, sortMembers)
  } catch {
    return undefined
  }
}

function sortMembers(_name: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}
