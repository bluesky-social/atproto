import { z } from 'zod'
import { isLastOccurrence } from './util.js'

export const SIG_KEY_USAGE = Object.freeze(['sign', 'verify'] as const)
export type SigKeyUsage = (typeof SIG_KEY_USAGE)[number]
/**
 * Determines if the given key usage is a signature operation, consistent with
 * the "sig" (signature) key use. Combine with {@link isPublicKeyUsage} or
 * {@link isPrivateKeyUsage} to only allow the public or private key operation.
 */
export function isSigKeyUsage(v: unknown): v is SigKeyUsage {
  return (SIG_KEY_USAGE as readonly unknown[]).includes(v)
}

export const ENC_KEY_USAGE = Object.freeze([
  'encrypt',
  'decrypt',
  'wrapKey',
  'unwrapKey',
  'deriveKey',
  'deriveBits',
] as const)
export type EncKeyUsage = (typeof ENC_KEY_USAGE)[number]
/**
 * Determines if the given key usage is an encryption, key wrapping or key
 * agreement operation, consistent with the "enc" (encryption) key use. Combine
 * with {@link isPublicKeyUsage} or {@link isPrivateKeyUsage} to only allow the
 * public or private key operations.
 *
 * > When a key is used to wrap another key and a public key use
 * > designation for the first key is desired, the "enc" (encryption)
 * > key use value is used, since key wrapping is a kind of encryption.
 * > The "enc" value is also to be used for public keys used for key
 * > agreement operations.
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7517#section-4.2}
 */
export function isEncKeyUsage(v: unknown): v is EncKeyUsage {
  return (ENC_KEY_USAGE as readonly unknown[]).includes(v)
}

export const PUBLIC_KEY_USAGE = Object.freeze([
  'verify',
  'encrypt',
  'wrapKey',
] as const)
export type PublicKeyUsage = (typeof PUBLIC_KEY_USAGE)[number]
export function isPublicKeyUsage(usage: unknown): usage is PublicKeyUsage {
  return (PUBLIC_KEY_USAGE as readonly unknown[]).includes(usage)
}

export const PRIVATE_KEY_USAGE = Object.freeze([
  'sign',
  'decrypt',
  'unwrapKey',
  'deriveKey',
  'deriveBits',
] as const)
export type PrivateKeyUsage = (typeof PRIVATE_KEY_USAGE)[number]
export function isPrivateKeyUsage(usage: unknown): usage is PrivateKeyUsage {
  return (PRIVATE_KEY_USAGE as readonly unknown[]).includes(usage)
}

export const KEY_USAGE = Object.freeze([
  ...PRIVATE_KEY_USAGE,
  ...PUBLIC_KEY_USAGE,
] as const)
export type KeyUsage = (typeof KEY_USAGE)[number]
export function isKeyUsage(usage: unknown): usage is KeyUsage {
  return (KEY_USAGE as readonly unknown[]).includes(usage)
}

/**
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7517#section-4 JSON Web Key (JWK) Format}
 * @see {@link https://www.iana.org/assignments/jose/jose.xhtml#web-key-parameters IANA "JSON Web Key Parameters" registry}
 */
const jwkBaseSchema = z.object({
  kty: z.string().min(1),
  alg: z.string().min(1).optional(),
  kid: z.string().min(1).optional(),
  use: z.enum(['sig', 'enc']).optional(),
  key_ops: z
    .array(z.enum(KEY_USAGE))
    .min(1, { message: 'At least one key usage must be specified' })
    // https://datatracker.ietf.org/doc/html/rfc7517#section-4.3
    // > Duplicate key operation values MUST NOT be present in the array.
    .refine((ops) => ops.every(isLastOccurrence), {
      message: 'key_ops must not contain duplicates',
    })
    .optional(),

  x5c: z.array(z.string()).optional(), // X.509 Certificate Chain
  x5t: z.string().min(1).optional(), // X.509 Certificate SHA-1 Thumbprint
  'x5t#S256': z.string().min(1).optional(), // X.509 Certificate SHA-256 Thumbprint
  x5u: z.string().url().optional(), // X.509 URL

  // https://www.w3.org/TR/webcrypto/
  ext: z.boolean().optional(), // Extractable

  // Federation Historical Keys Response
  // https://openid.net/specs/openid-federation-1_0.html#name-federation-historical-keys-res
  iat: z.number().int().optional(), // Issued At (timestamp)
  exp: z.number().int().optional(), // Expiration Time (timestamp)
  nbf: z.number().int().optional(), // Not Before (timestamp)
  revoked: z //  properties of the revocation
    .object({
      revoked_at: z.number().int(),
      reason: z.string().optional(),
    })
    .optional(),
})

export type JwkBase = z.infer<typeof jwkBaseSchema>

const jwkRsaKeySchema = jwkBaseSchema.extend({
  kty: z.literal('RSA'),
  alg: z
    .enum(['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'])
    .optional(),

  n: z.string().min(1), // Modulus
  e: z.string().min(1), // Exponent

  d: z.string().min(1).optional(), // Private Exponent
  p: z.string().min(1).optional(), // First Prime Factor
  q: z.string().min(1).optional(), // Second Prime Factor
  dp: z.string().min(1).optional(), // First Factor CRT Exponent
  dq: z.string().min(1).optional(), // Second Factor CRT Exponent
  qi: z.string().min(1).optional(), // First CRT Coefficient
  oth: z
    .array(
      z.object({
        r: z.string().optional(),
        d: z.string().optional(),
        t: z.string().optional(),
      }),
    )
    .min(1)
    .optional(), // Other Primes Info
})

const jwkEcKeySchema = jwkBaseSchema.extend({
  kty: z.literal('EC'),
  alg: z.enum(['ES256', 'ES384', 'ES512']).optional(),
  crv: z.enum(['P-256', 'P-384', 'P-521']),

  x: z.string().min(1),
  y: z.string().min(1),

  d: z.string().min(1).optional(), // ECC Private Key
})

const jwkEcSecp256k1KeySchema = jwkBaseSchema.extend({
  kty: z.literal('EC'),
  alg: z.enum(['ES256K']).optional(),
  crv: z.enum(['secp256k1']),

  x: z.string().min(1),
  y: z.string().min(1),

  d: z.string().min(1).optional(), // ECC Private Key
})

const jwkOkpKeySchema = jwkBaseSchema.extend({
  kty: z.literal('OKP'),
  alg: z.enum(['EdDSA']).optional(),
  crv: z.enum(['Ed25519', 'Ed448']),

  x: z.string().min(1),
  d: z.string().min(1).optional(), // ECC Private Key
})

const jwkSymKeySchema = jwkBaseSchema.extend({
  kty: z.literal('oct'), // Octet Sequence (used to represent symmetric keys)
  alg: z.enum(['HS256', 'HS384', 'HS512']).optional(),

  k: z.string(), // Key Value (base64url encoded)
})

/**
 * Zod parser for known JWK types
 */
export const jwkSchema = z
  .union([
    jwkRsaKeySchema,
    jwkEcKeySchema,
    jwkEcSecp256k1KeySchema,
    jwkOkpKeySchema,
    jwkSymKeySchema,
  ])
  // @TODO These rules should be applied to jwkBaseSchema, but Zod 3 doesn't
  // support extending refined schemas. Move these to the base schema when we
  // upgrade to Zod 4.
  .refine(
    // https://datatracker.ietf.org/doc/html/rfc7517#section-4.2
    // > The "use" (public key use) parameter identifies the intended use of the
    // > public key
    (k): boolean => k.use == null || isPublicJwk(k),
    {
      message: '"use" can only be used with public keys',
      path: ['use'],
    },
  )
  .refine(
    (k): boolean => !k.key_ops?.some(isPrivateKeyUsage) || isPrivateJwk(k),
    {
      message: 'private key usage not allowed for public keys',
      path: ['key_ops'],
    },
  )
  .refine(
    // https://datatracker.ietf.org/doc/html/rfc7517#section-4.3
    // > The "use" and "key_ops" JWK members SHOULD NOT be used together;
    // > however, if both are used, the information they convey MUST be
    // > consistent.
    // "use" is a public key member (see above)
    (k): boolean =>
      k.use == null ||
      k.key_ops == null ||
      (k.use === 'sig' &&
        k.key_ops.every(isPublicKeyUsage) &&
        k.key_ops.every(isSigKeyUsage)) ||
      (k.use === 'enc' &&
        k.key_ops.every(isPublicKeyUsage) &&
        k.key_ops.every(isEncKeyUsage)),
    {
      message: '"key_ops" must be consistent with "use"',
      path: ['key_ops'],
    },
  )

export type Jwk = z.output<typeof jwkSchema>

/** @deprecated use {@link jwkSchema} instead */
export const jwkValidator = jwkSchema

export const jwkPubSchema = jwkSchema
  .refine(hasKid, {
    message: '"kid" is required',
    path: ['kid'],
  })
  // @NOTE for legacy reasons, we don't impose the presence of either "use" or "key_ops"
  .refine(isPublicJwk, {
    message: 'private key not allowed',
  })
  .refine((k): boolean => !k.key_ops || k.key_ops.every(isPublicKeyUsage), {
    message: '"key_ops" must not contain private key usage for public keys',
    path: ['key_ops'],
  })

export type PublicJwk = z.output<typeof jwkPubSchema>

export const jwkPrivateSchema = jwkSchema
  // @NOTE we don't impose the presence of "kid"
  .refine(isPrivateJwk, {
    message: 'private key required',
  })

export type PrivateJwk = z.output<typeof jwkPrivateSchema>

export function hasKid<J extends object>(
  jwk: J,
): jwk is J & { kid: NonNullable<unknown> } {
  return 'kid' in jwk && jwk.kid != null
}

export function hasSharedSecretJwk<J extends object>(
  jwk: J,
): jwk is J & { k: NonNullable<unknown> } {
  return 'k' in jwk && jwk.k != null
}

export function hasPrivateSecretJwk<J extends object>(
  jwk: J,
): jwk is J & { d: NonNullable<unknown> } {
  return 'd' in jwk && jwk.d != null
}

/**
 * Every JWK member that holds private key material. A JWK with any of them is
 * private, even if it lacks "d" (which RFC 7518 requires of RSA private keys).
 *
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-6.2.2 EC private keys}
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-6.3.2 RSA private keys}
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-6.4 Symmetric keys}
 * @see {@link https://datatracker.ietf.org/doc/html/rfc8037#section-2 OKP private keys}
 * @see {@link https://www.rfc-editor.org/rfc/rfc9964 AKP (ML-DSA) private keys}
 * @see {@link https://www.iana.org/assignments/jose/jose.xhtml#web-key-parameters IANA "JSON Web Key Parameters" registry} (every member of class "Private")
 */
const PRIVATE_JWK_PARAMETER_NAMES = Object.freeze([
  // EC, OKP & RSA
  'd',
  // RSA
  'p',
  'q',
  'dp',
  'dq',
  'qi',
  'oth',
  // oct
  'k',
  // AKP (ML-DSA)
  'priv',
] as const)
export type PrivateJwkParameterName =
  (typeof PRIVATE_JWK_PARAMETER_NAMES)[number]

type WithPrivateMember = {
  [K in PrivateJwkParameterName]: { [P in K]: NonNullable<unknown> | null }
}[PrivateJwkParameterName]

export function isPrivateJwk<J extends object>(
  jwk: J,
): jwk is J & WithPrivateMember {
  for (const name of PRIVATE_JWK_PARAMETER_NAMES) {
    // Even null: such a JWK is invalid, so fail closed
    if ((jwk as Record<string, unknown>)[name] !== undefined) {
      return true
    }
  }
  return false
}

export function isPublicJwk<J extends object>(
  jwk: J,
): jwk is Extract<
  Exclude<J, { k: NonNullable<unknown> }>,
  { d?: NonNullable<unknown> }
> & { [K in PrivateJwkParameterName]?: never } {
  return !isPrivateJwk(jwk)
}

/**
 * The members of a private key's JWK that its public JWK keeps. Anything else
 * (private key material, or members this library doesn't know) is left out.
 * "use" and "key_ops" are left out too, as they describe the private key.
 */
const PUBLIC_JWK_PARAMETER_NAMES = Object.freeze([
  'kty',
  'alg',
  'kid',
  'x5c',
  'x5t',
  'x5t#S256',
  'x5u',
  'ext',
  'iat',
  'exp',
  'nbf',
  'revoked',
  // EC & OKP
  'crv',
  'x',
  'y',
  // RSA
  'n',
  'e',
  // AKP (ML-DSA)
  'pub',
] as const)
export type PublicJwkParameterName = (typeof PUBLIC_JWK_PARAMETER_NAMES)[number]

export function pickPublicMembers<J extends object>(
  jwk: J,
): J extends unknown
  ? { -readonly [K in PublicJwkParameterName & keyof J]?: J[K] }
  : never {
  const members: Record<string, unknown> = {}
  for (const name of PUBLIC_JWK_PARAMETER_NAMES) {
    if (name in jwk) {
      const value = (jwk as Record<string, unknown>)[name]
      if (value !== undefined) members[name] = value
    }
  }
  return members as any
}
