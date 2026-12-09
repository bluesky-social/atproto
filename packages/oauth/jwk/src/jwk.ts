import { z } from 'zod'
import { base64urlByteLength, base64urlFirstByte } from './base64url.js'
import { JWS_ALGORITHM_INFO } from './jws-algorithms.js'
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
 * The canonical base64url encoding (RFC 7515 §2) of exactly `length` bytes, so
 * that a key has one encoding, and one thumbprint (RFC 7638 §7). Without a
 * `length`, of at least one byte.
 *
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-6.2.1.2 RFC 7518 §6.2.1.2}
 */
function binaryMemberSchema(length?: number) {
  return z.string().refine(
    (value) => {
      const actual = base64urlByteLength(value)
      return (
        actual !== null && (length == null ? actual > 0 : actual === length)
      )
    },
    {
      message:
        length == null
          ? 'Expected non-empty canonical base64url'
          : `Expected the canonical base64url encoding of ${length} bytes`,
    },
  )
}

/**
 * A 2048 to 4096 bit RSA modulus, as an unsigned integer with no leading zero
 * byte (RFC 7518 §6.3.1.1).
 */
const rsaModulusSchema = z.string().refine(
  (value) => {
    const length = base64urlByteLength(value)
    if (length === null || length < 256 || length > 512) return false
    const first = base64urlFirstByte(value)
    return length === 256 ? first >= 0x80 : first !== 0
  },
  {
    message:
      'Expected a 2048 to 4096 bit modulus as canonical base64url, with no leading zero byte',
  },
)

/** RSA private key members: at most as long as a 4096 bit modulus. */
const rsaPrivateMemberSchema = z.string().refine(
  (value) => {
    const length = base64urlByteLength(value)
    return length !== null && length > 0 && length <= 512
  },
  { message: 'Expected non-empty canonical base64url' },
)

/**
 * RFC 7519 §2 NumericDate: any finite number, including non-integers. No range
 * is applied, as only key selection reads them.
 */
const numericDateSchema = z.number().finite()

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
  iat: numericDateSchema.optional(), // Issued At (timestamp)
  exp: numericDateSchema.optional(), // Expiration Time (timestamp)
  nbf: numericDateSchema.optional(), // Not Before (timestamp)
  revoked: z //  properties of the revocation
    .object({
      revoked_at: numericDateSchema,
      reason: z.string().optional(),
    })
    .optional(),
})

export type JwkBase = z.infer<typeof jwkBaseSchema>

const RSA_PRIVATE_MEMBER_NAMES = Object.freeze([
  'd',
  'p',
  'q',
  'dp',
  'dq',
  'qi',
] as const)

const jwkRsaKeySchema = jwkBaseSchema
  .extend({
    kty: z.literal('RSA'),
    alg: z
      .enum(['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'])
      .optional(),

    n: rsaModulusSchema, // Modulus
    // @NOTE 65537 is the only public exponent allowed (RFC 7518 §6.3.1.2
    // requires its minimal encoding)
    e: z.literal('AQAB'), // Exponent

    d: rsaPrivateMemberSchema.optional(), // Private Exponent
    p: rsaPrivateMemberSchema.optional(), // First Prime Factor
    q: rsaPrivateMemberSchema.optional(), // Second Prime Factor
    dp: rsaPrivateMemberSchema.optional(), // First Factor CRT Exponent
    dq: rsaPrivateMemberSchema.optional(), // Second Factor CRT Exponent
    qi: rsaPrivateMemberSchema.optional(), // First CRT Coefficient
    // Multi-prime keys are not supported. Declared so that such a key is
    // rejected rather than stripped of its other primes.
    oth: z.undefined({
      invalid_type_error: 'Multi-prime RSA keys ("oth") are not supported',
    }), // Other Primes Info
  })
  .superRefine((jwk, ctx) => {
    // https://datatracker.ietf.org/doc/html/rfc7518#section-6.3.2
    const count = RSA_PRIVATE_MEMBER_NAMES.filter((n) => jwk[n] != null).length
    if (count !== 0 && count !== RSA_PRIVATE_MEMBER_NAMES.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'RSA private keys require "d", "p", "q", "dp", "dq" and "qi"',
      })
    }
  })

function jwkEcKeySchema<C extends string, A extends string>(
  crv: C,
  alg: A,
  size: number,
) {
  return jwkBaseSchema.extend({
    kty: z.literal('EC'),
    alg: z.literal(alg).optional(),
    crv: z.literal(crv),

    x: binaryMemberSchema(size),
    y: binaryMemberSchema(size),

    d: binaryMemberSchema(size).optional(), // ECC Private Key
  })
}

const jwkOkpKeySchema = jwkBaseSchema.extend({
  kty: z.literal('OKP'),
  // https://datatracker.ietf.org/doc/html/rfc9864
  alg: z.enum(['Ed25519', 'EdDSA']).optional(),
  crv: z.literal('Ed25519'),

  x: binaryMemberSchema(32),
  d: binaryMemberSchema(32).optional(), // ECC Private Key
})

/**
 * @see {@link https://www.rfc-editor.org/rfc/rfc9964 RFC 9964}
 */
function jwkAkpKeySchema<A extends 'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'>(
  alg: A,
) {
  return jwkBaseSchema.extend({
    kty: z.literal('AKP'), // Algorithm Key Pair
    alg: z.literal(alg), // Required, as the key type does not imply it

    pub: binaryMemberSchema(JWS_ALGORITHM_INFO[alg].publicKeyLength), // Public Key
    priv: binaryMemberSchema(32).optional(), // Private Key (the seed)
  })
}

const jwkSymKeySchema = jwkBaseSchema.extend({
  kty: z.literal('oct'), // Octet Sequence (used to represent symmetric keys)
  alg: z.enum(['HS256', 'HS384', 'HS512']).optional(),

  // @NOTE The RFC 7518 §3.2 minimum length is enforced by the key importers,
  // which can opt out of it, not here.
  k: binaryMemberSchema(), // Key Value
})

const jwkEcP256KeySchema = jwkEcKeySchema('P-256', 'ES256', 32)
const jwkEcP384KeySchema = jwkEcKeySchema('P-384', 'ES384', 48)
const jwkEcP521KeySchema = jwkEcKeySchema('P-521', 'ES512', 66)
const jwkEcSecp256k1KeySchema = jwkEcKeySchema('secp256k1', 'ES256K', 32)
const jwkMlDsa44KeySchema = jwkAkpKeySchema('ML-DSA-44')
const jwkMlDsa65KeySchema = jwkAkpKeySchema('ML-DSA-65')
const jwkMlDsa87KeySchema = jwkAkpKeySchema('ML-DSA-87')

type JwkVariantSchema =
  | typeof jwkRsaKeySchema
  | typeof jwkEcP256KeySchema
  | typeof jwkEcP384KeySchema
  | typeof jwkEcP521KeySchema
  | typeof jwkEcSecp256k1KeySchema
  | typeof jwkOkpKeySchema
  | typeof jwkSymKeySchema
  | typeof jwkMlDsa44KeySchema
  | typeof jwkMlDsa65KeySchema
  | typeof jwkMlDsa87KeySchema

type JwkVariant = z.output<JwkVariantSchema>

/**
 * The schema for a JWK's "kty" (and "crv" or "alg"), or the member that
 * selects none.
 */
function jwkVariantSchemaFor({
  kty,
  crv,
  alg,
}: Record<string, unknown>): JwkVariantSchema | 'kty' | 'crv' | 'alg' {
  switch (kty) {
    case 'RSA':
      return jwkRsaKeySchema
    case 'EC':
      switch (crv) {
        case 'P-256':
          return jwkEcP256KeySchema
        case 'P-384':
          return jwkEcP384KeySchema
        case 'P-521':
          return jwkEcP521KeySchema
        case 'secp256k1':
          return jwkEcSecp256k1KeySchema
        default:
          return 'crv'
      }
    case 'OKP':
      return jwkOkpKeySchema
    case 'oct':
      return jwkSymKeySchema
    case 'AKP':
      switch (alg) {
        case 'ML-DSA-44':
          return jwkMlDsa44KeySchema
        case 'ML-DSA-65':
          return jwkMlDsa65KeySchema
        case 'ML-DSA-87':
          return jwkMlDsa87KeySchema
        default:
          return 'alg'
      }
    default:
      return 'kty'
  }
}

/**
 * Parses a JWK with the one schema its "kty" (and "crv" or "alg") selects,
 * rather than trying each in turn: the cost of rejecting an entry of an
 * untrusted JWK Set stays that of one schema, and its errors are that schema's.
 */
const jwkVariantSchema: z.ZodType<JwkVariant, z.ZodTypeDef, unknown> = z
  .unknown()
  .transform((value, ctx): JwkVariant => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Expected a JWK object',
        fatal: true,
      })
      return z.NEVER
    }

    const schema = jwkVariantSchemaFor(value as Record<string, unknown>)
    if (typeof schema === 'string') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unsupported "${schema}"`,
        path: [schema],
        fatal: true,
      })
      return z.NEVER
    }

    const result = schema.safeParse(value)
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, fatal: true })
      }
      return z.NEVER
    }
    return result.data
  })

/**
 * Zod parser for known JWK types
 */
export const jwkSchema = jwkVariantSchema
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

/**
 * A public key of any type, from untrusted input: any private member rejects
 * it, even one its key type does not use (e.g. "k" or "priv" on an EC key),
 * which would otherwise be stripped and the leak hidden. "kid" is optional, as
 * DPoP and bare keys have none.
 */
export const publicJwkSchema = z
  .unknown()
  .superRefine((value, ctx) => {
    if (value !== null && typeof value === 'object' && isPrivateJwk(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'private key not allowed',
        fatal: true,
      })
    }
  })
  .pipe(jwkSchema)
  // @NOTE for legacy reasons, we don't impose the presence of either "use" or "key_ops"
  .refine(isPublicJwk, {
    message: 'private key not allowed',
  })
  .refine((k): boolean => !k.key_ops || k.key_ops.every(isPublicKeyUsage), {
    message: '"key_ops" must not contain private key usage for public keys',
    path: ['key_ops'],
  })

export type PublicJwk = z.output<typeof publicJwkSchema>

/**
 * A public key in a JWK Set, where keys are selected by "kid".
 */
export const jwksEntrySchema = publicJwkSchema.refine(hasKid, {
  message: '"kid" is required',
  path: ['kid'],
})

export type JwksEntry = z.output<typeof jwksEntrySchema>

export const jwkPrivateSchema = jwkSchema
  // @NOTE we don't impose the presence of "kid"
  .refine(isPrivateJwk, {
    message: 'private key required',
  })

export type PrivateJwk = z.output<typeof jwkPrivateSchema>

/**
 * The members of a public key that its thumbprint covers (RFC 7638 §3.2, RFC
 * 9964 §6), and nothing else.
 */
export type BareJwk =
  | Pick<Extract<Jwk, { kty: 'EC' }>, 'crv' | 'kty' | 'x' | 'y'>
  | Pick<Extract<Jwk, { kty: 'OKP' }>, 'crv' | 'kty' | 'x'>
  | Pick<Extract<Jwk, { kty: 'RSA' }>, 'e' | 'kty' | 'n'>
  | Pick<Extract<Jwk, { kty: 'AKP' }>, 'alg' | 'kty' | 'pub'>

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
): jwk is Exclude<J, WithPrivateMember> & {
  [K in PrivateJwkParameterName]?: never
} {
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
