// A test-only node:crypto backend, for the suites that need real signatures
// (the jose differential). It extends JwsKey, whose decorators vitest does not
// lower, so it lives in ./tests and imports the built package. It must not use
// @atproto/jwk-node, which depends on this package.
import {
  type JsonWebKey,
  type KeyObject,
  constants,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  JwsKey,
  isJwsAlgorithm,
  isPrivateJwk,
} from '@atproto/jwk'

/**
 * The algorithms node:crypto supports on the running Node: all 18, except
 * ML-DSA before 24.7.
 */
export const TEST_ALGORITHMS: readonly JwsAlgorithm[] = Object.freeze(
  JWS_ALGORITHMS.filter((alg) => {
    if (JWS_ALGORITHM_INFO[alg].family !== 'ml-dsa') return true
    try {
      generatePrivateKey(alg.toLowerCase())
      return true
    } catch {
      return false
    }
  }),
)

/**
 * Signs `input` with the key material of `jwk` (private, or an oct secret),
 * whatever its "alg" says: the differential corpus signs tokens our own
 * encoder refuses to produce.
 */
export function signWithJwk(
  alg: JwsAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  input: Uint8Array,
): Uint8Array {
  return signWithKeyObject(alg, toKeyObject(jwk), input)
}

/**
 * A key backed by node:crypto. The KeyObject is created on first use.
 */
export class TestKey extends JwsKey {
  #keyObject?: KeyObject

  protected signBytes(alg: JwsAlgorithm, input: Uint8Array): Uint8Array {
    return signWithKeyObject(alg, this.#getKeyObject(), input)
  }

  protected verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
    signature: Uint8Array,
  ): boolean {
    const key = this.#getKeyObject()
    const params = algorithmParams(alg)
    if (params.hmac) {
      // @NOTE JwsKey only calls this with a signature of the right length
      return timingSafeEqual(
        createHmac(params.hash, key).update(input).digest(),
        signature,
      )
    }
    return verify(params.hash, input, { key, ...params.options }, signature)
  }

  protected digest(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
    return sha(hash, data)
  }

  #getKeyObject(): KeyObject {
    return (this.#keyObject ??= toKeyObject(this.jwk))
  }
}

/**
 * A {@link JwkPlatform} on {@link TestKey}. Like a real backend, it binds
 * `options.alg` to the key, refuses a private key from `importPublicJwk` and
 * an HMAC secret shorter than its algorithm's hash, and reports invalid input
 * as a {@link JwkError}.
 */
export const testPlatform: JwkPlatform = {
  importKey(input, options) {
    const jwk = typeof input === 'string' ? parseJwkJson(input) : input
    return createTestKey({
      ...jwk,
      ...(options?.kid !== undefined && { kid: options.kid }),
      ...(options?.alg !== undefined && { alg: options.alg }),
    })
  },
  importPublicJwk(jwk, options) {
    if (jwk === null || typeof jwk !== 'object' || isPrivateJwk(jwk)) {
      throw new JwkError('Expected a public JWK')
    }
    return createTestKey(
      options?.alg !== undefined ? { ...jwk, alg: options.alg } : jwk,
    )
  },
  async generateKey(algs, options) {
    for (const alg of algs) {
      if (!(TEST_ALGORITHMS as readonly string[]).includes(alg)) continue
      return new TestKey({
        ...generateTestJwk(alg as JwsAlgorithm),
        ...(options?.kid !== undefined && { kid: options.kid }),
      } as Jwk)
    }
    throw new JwkUnsupportedError('No supported algorithm')
  },
  getSupportedAlgorithms() {
    return TEST_ALGORITHMS
  },
  digest(hash, data) {
    return sha(hash, data)
  },
}

/**
 * A fresh private JWK (an oct secret for HS*) without "alg", except for AKP
 * keys, which require it. An RSA key supports every RS* and PS* algorithm, an
 * Ed25519 key both "Ed25519" and "EdDSA", an oct key every HS* algorithm its
 * length allows.
 */
export function generateTestJwk(alg: JwsAlgorithm): Jwk {
  const info = JWS_ALGORITHM_INFO[alg]
  switch (info.family) {
    case 'hmac':
      return {
        kty: 'oct',
        k: randomBytes(info.minSecretLength!).toString('base64url'),
      }
    case 'rsa-pkcs1':
    case 'rsa-pss':
      return generateRsaJwk()
    case 'ecdsa':
      return exportJwk(generatePrivateKey('ec', { namedCurve: info.crv }))
    case 'eddsa':
      return exportJwk(generatePrivateKey('ed25519'))
    case 'ml-dsa':
      return exportJwk(generatePrivateKey(alg.toLowerCase()))
  }
}

/**
 * An RSA private JWK. Moduli outside 2048–4096 bits, and exponents other than
 * 65537, make JWKs our schema rejects.
 */
export function generateRsaJwk(
  modulusLength = 2048,
  publicExponent = 65537,
): Jwk {
  return exportJwk(generatePrivateKey('rsa', { modulusLength, publicExponent }))
}

const testJwks = new Map<string, Jwk>()

/**
 * Like {@link generateTestJwk}, but the same key for the same `alg` and
 * `index`, for the whole test file.
 */
export function testJwk(alg: JwsAlgorithm, index = 0): Jwk {
  const id = `${alg}#${index}`
  let jwk = testJwks.get(id)
  if (!jwk) testJwks.set(id, (jwk = generateTestJwk(alg)))
  return jwk
}

/**
 * The public members of a JWK (an oct JWK has none: it is returned as is).
 */
export function toPublicJwk<J extends object>(jwk: J): J {
  if ((jwk as { kty?: unknown }).kty === 'oct') return jwk
  return Object.fromEntries(
    Object.entries(jwk).filter(([name]) => !PRIVATE_MEMBERS.has(name)),
  ) as J
}

const PRIVATE_MEMBERS = new Set([
  'd',
  'p',
  'q',
  'dp',
  'dq',
  'qi',
  'oth',
  'priv',
])

/**
 * A {@link TestKey}, with JWKs node:crypto cannot import turned into a
 * {@link JwkUnsupportedError}, as a real backend reports them.
 */
function createTestKey(jwk: unknown): TestKey {
  const { alg, k } = jwk as { alg?: unknown; k?: unknown }
  if (
    typeof alg === 'string' &&
    !(TEST_ALGORITHMS as readonly string[]).includes(alg)
  ) {
    throw new JwkUnsupportedError('Unsupported "alg" (Algorithm)')
  }
  const minSecretLength = isJwsAlgorithm(alg)
    ? JWS_ALGORITHM_INFO[alg].minSecretLength
    : undefined
  if (
    minSecretLength !== undefined &&
    typeof k === 'string' &&
    Buffer.from(k, 'base64url').length < minSecretLength
  ) {
    throw new JwkError('HMAC secret too short')
  }
  return new TestKey(jwk as Jwk)
}

function parseJwkJson(json: string): Jwk {
  try {
    return JSON.parse(json)
  } catch (cause) {
    throw new JwkError('Invalid JWK JSON', { cause })
  }
}

function sha(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
  return createHash(hash).update(data).digest()
}

function generatePrivateKey(type: string, options?: object): KeyObject {
  // @NOTE @types/node 22 does not know the "ml-dsa-*" key types
  const generate = generateKeyPairSync as (
    type: string,
    options?: object,
  ) => { privateKey: KeyObject }
  return generate(type, options).privateKey
}

function exportJwk(key: KeyObject): Jwk {
  return key.export({ format: 'jwk' }) as Jwk
}

function toKeyObject(jwk: Readonly<Record<string, unknown>>): KeyObject {
  if (jwk.kty === 'oct') {
    return createSecretKey(Buffer.from(jwk.k as string, 'base64url'))
  }
  // node:crypto reads only the members it knows
  const key = jwk as JsonWebKey
  return isPrivateJwk(jwk)
    ? createPrivateKey({ key, format: 'jwk' })
    : createPublicKey({ key, format: 'jwk' })
}

function signWithKeyObject(
  alg: JwsAlgorithm,
  key: KeyObject,
  input: Uint8Array,
): Uint8Array {
  const params = algorithmParams(alg)
  if (params.hmac) return createHmac(params.hash, key).update(input).digest()
  return sign(params.hash, input, { key, ...params.options })
}

type AlgorithmParams =
  | { hmac: true; hash: JwsHashAlgorithm }
  | {
      hmac: false
      hash: JwsHashAlgorithm | null
      options: {
        dsaEncoding?: 'ieee-p1363'
        padding?: number
        saltLength?: number
      }
    }

function algorithmParams(alg: JwsAlgorithm): AlgorithmParams {
  const { family, hash = null } = JWS_ALGORITHM_INFO[alg]
  switch (family) {
    case 'hmac':
      return { hmac: true, hash: hash! }
    case 'rsa-pkcs1':
      return { hmac: false, hash, options: {} }
    case 'rsa-pss':
      return {
        hmac: false,
        hash,
        options: {
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        },
      }
    case 'ecdsa':
      return { hmac: false, hash, options: { dsaEncoding: 'ieee-p1363' } }
    case 'eddsa':
    case 'ml-dsa':
      return { hmac: false, hash: null, options: {} }
  }
}
