// Key, JwsKey and Keyset use TC39 decorators, which vitest's transform (oxc)
// does not lower: their tests live in ./tests and import the built package
// (tsc lowers them). Run `pnpm build` before these tests.
import { createHash, randomUUID } from 'node:crypto'
import {
  type Awaitable,
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  JwsKey,
  type JwtPayload,
  type JwtSignHeader,
  Key,
  type ParsedCompactJws,
  type SignedJwt,
  base64urlDecode,
  base64urlEncode,
  computeJwkThumbprint,
  extractJktComponents,
  isJwsAlgorithm,
  isPrivateJwk,
} from '@atproto/jwk'

/**
 * A key whose "signature" hashes its public members with the signing input: a
 * token verifies with the key that signed it, or its public counterpart, and
 * with no other, without any real cryptography. Signatures have the length of
 * the algorithm's (RSA: of the modulus). The digest is a real one, so that
 * thumbprints are.
 *
 * The primitives are public, for tests to spy on.
 */
export class DummyKey extends JwsKey {
  signBytes(alg: JwsAlgorithm, input: Uint8Array): Awaitable<Uint8Array> {
    return dummySignature(this, alg, input)
  }

  verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
    signature: Uint8Array,
  ): Awaitable<boolean> {
    return Buffer.from(dummySignature(this, alg, input)).equals(signature)
  }

  digest(hash: JwsHashAlgorithm, data: Uint8Array): Awaitable<Uint8Array> {
    return sha(hash, data)
  }
}

/**
 * A {@link DummyKey} whose overridden `verifyJws` answers with a truthy
 * non-boolean, match or not: callers must count only `true`.
 */
export class NonBooleanKey extends DummyKey {
  async verifyJws(jws: ParsedCompactJws): Promise<boolean> {
    const verified = await super.verifyJws(jws)
    return (verified ? 'match' : 'mismatch') as unknown as boolean
  }
}

/**
 * A key that can sign but not verify, as a native key (ExpoKey) does. Its
 * tokens verify with a {@link DummyKey} made from the same JWK.
 */
export class NativeKey extends Key {
  async deriveJwkThumbprint(hash?: JwsHashAlgorithm): Promise<string> {
    return computeJwkThumbprint(this.jwk, sha, hash)
  }

  async createJwt(
    header: JwtSignHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt> {
    return new DummyKey(this.jwk).createJwt(header, payload)
  }
}

export type DummyKeyType =
  | 'P-256'
  | 'P-384'
  | 'P-521'
  | 'secp256k1'
  | 'Ed25519'
  | 'RSA'
  | 'oct'
  | 'ML-DSA-44'
  | 'ML-DSA-65'
  | 'ML-DSA-87'

/**
 * A private JWK of `type`, with canonical members of the exact lengths the key
 * type requires. They are derived from `seed`, which defaults to the type and
 * the "kid" of `extra`: keys of the same type and "kid" share their material
 * (e.g. a signer and a revoked verifier), others do not. A member of `extra`
 * set to `undefined` (e.g. `d`) is left out of the key.
 */
export function dummyJwk(
  type: DummyKeyType = 'P-256',
  extra: Record<string, unknown> = {},
  seed = `${type}:${String(extra.kid ?? '')}`,
): Jwk {
  const b = (name: string, length: number) =>
    bytes(`${seed}:${name}`, length).toString('base64url')

  const members = ((): Record<string, unknown> => {
    switch (type) {
      case 'P-256':
      case 'secp256k1':
        return ec(type, 32)
      case 'P-384':
        return ec(type, 48)
      case 'P-521':
        return ec(type, 66)
      case 'Ed25519':
        return { kty: 'OKP', crv: 'Ed25519', x: b('x', 32), d: b('d', 32) }
      case 'RSA': {
        const n = bytes(`${seed}:n`, 256)
        n[0] |= 0x80 // 2048 bits exactly
        return {
          kty: 'RSA',
          n: n.toString('base64url'),
          e: 'AQAB',
          d: b('d', 256),
          p: b('p', 128),
          q: b('q', 128),
          dp: b('dp', 128),
          dq: b('dq', 128),
          qi: b('qi', 128),
        }
      }
      case 'oct':
        return { kty: 'oct', k: b('k', 32) }
      case 'ML-DSA-44':
      case 'ML-DSA-65':
      case 'ML-DSA-87':
        return {
          kty: 'AKP',
          alg: type,
          pub: b('pub', JWS_ALGORITHM_INFO[type].publicKeyLength!),
          priv: b('priv', 32),
        }
    }
  })()

  function ec(crv: string, size: number) {
    return { kty: 'EC', crv, x: b('x', size), y: b('y', size), d: b('d', size) }
  }

  const jwk: Record<string, unknown> = { ...members, ...extra }
  for (const name of Object.keys(jwk)) {
    if (jwk[name] === undefined) delete jwk[name]
  }
  return jwk as Jwk
}

/** The type of key that signs with `alg`. */
export const DUMMY_KEY_TYPES: { readonly [A in JwsAlgorithm]: DummyKeyType } = {
  HS256: 'oct',
  HS384: 'oct',
  HS512: 'oct',
  PS256: 'RSA',
  PS384: 'RSA',
  PS512: 'RSA',
  RS256: 'RSA',
  RS384: 'RSA',
  RS512: 'RSA',
  ES256: 'P-256',
  ES384: 'P-384',
  ES512: 'P-521',
  ES256K: 'secp256k1',
  Ed25519: 'Ed25519',
  EdDSA: 'Ed25519',
  'ML-DSA-44': 'ML-DSA-44',
  'ML-DSA-65': 'ML-DSA-65',
  'ML-DSA-87': 'ML-DSA-87',
}

/**
 * A {@link JwkPlatform} of {@link DummyKey}s, with a real digest. Tests spy on
 * (or replace) its members.
 */
export function dummyPlatform(): JwkPlatform {
  return {
    importKey(input, options) {
      const jwk = typeof input === 'string' ? JSON.parse(input) : input
      return new DummyKey({ ...jwk, ...options })
    },
    importPublicJwk(jwk, options) {
      if (jwk === null || typeof jwk !== 'object' || isPrivateJwk(jwk)) {
        throw new JwkError('Invalid public JWK')
      }
      // Binds an alg-less key to the algorithm it is imported for
      return new DummyKey({ ...jwk, ...options } as Jwk)
    },
    async generateKey(algs, options) {
      for (const alg of algs) {
        if (!(alg in DUMMY_KEY_TYPES)) continue
        const type = DUMMY_KEY_TYPES[alg as JwsAlgorithm]
        const extra = type === 'Ed25519' ? {} : { alg }
        return new DummyKey(
          dummyJwk(type, { ...extra, ...options }, randomUUID()),
        )
      }
      throw new JwkUnsupportedError()
    },
    getSupportedAlgorithms: () => JWS_ALGORITHMS,
    digest: sha,
  }
}

/**
 * Signs `header` and `payload` as they are, without the checks of
 * {@link JwsKey.createJwt}: for tokens a peer could forge. An unknown "alg"
 * gets 64 zero bytes as signature.
 */
export async function signJwt(
  key: DummyKey,
  header: Readonly<{ alg: string; [param: string]: unknown }>,
  payload: Readonly<Record<string, unknown>>,
): Promise<string> {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = `${encode(header)}.${encode(payload)}`
  const signature = isJwsAlgorithm(header.alg)
    ? await key.signBytes(header.alg, new Uint8Array(Buffer.from(input)))
    : new Uint8Array(64)
  return `${input}.${base64urlEncode(signature)}`
}

/** The error `fn` throws. */
export function thrown(fn: () => unknown): unknown {
  try {
    fn()
  } catch (err) {
    return err
  }
  throw new Error('Expected a throw')
}

/** `token` with its signature replaced. */
export function withSignature(token: string, signature: Uint8Array): string {
  const [header, payload] = token.split('.')
  return `${header}.${payload}.${base64urlEncode(signature)}`
}

/** The signature of `token`. */
export function signatureOf(token: string): Uint8Array {
  return base64urlDecode(token.split('.')[2])!
}

function dummySignature(
  key: JwsKey,
  alg: JwsAlgorithm,
  input: Uint8Array,
): Uint8Array {
  // RSA signatures are as long as the modulus (2048 bits for any other key,
  // which can only forge one)
  const { n } = key.jwk as { n?: string }
  const length =
    JWS_ALGORITHM_INFO[alg].signatureLength ??
    (n ? base64urlDecode(n)!.length : 256)
  const signature = createHash('shake256', { outputLength: length })
    .update(JSON.stringify(extractJktComponents(key.jwk)))
    .update(`\0${alg}\0`)
    .update(input)
    .digest()
  // S < 2^254 < N / 2: JwsKey would replace a high S with N - S, which this
  // fake verifier would then reject.
  if (alg === 'ES256K') signature[32] &= 0x3f
  return signature
}

function bytes(seed: string, length: number): Buffer {
  return createHash('shake256', { outputLength: length }).update(seed).digest()
}

function sha(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
  return createHash(hash).update(data).digest()
}
