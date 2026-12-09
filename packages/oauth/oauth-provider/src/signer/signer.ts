import type { ZodError, z } from 'zod'
import {
  type JwsAlgorithmSelection,
  type JwsHeader,
  type JwsKey,
  JwtClaimError,
  type JwtPayload,
  type JwtPayloadGetter,
  Keyset,
  type KeysetSignHeader,
  type SignedJwt,
  type VerifyOptions,
  type VerifyResult,
} from '@atproto/jwk'
import { dateToEpoch } from '../lib/util/date.js'
import type { OmitKey, RequiredKey } from '../lib/util/type.js'
import { EPHEMERAL_SESSION_MAX_AGE } from '../oauth-constants.js'
import {
  type AccessTokenPayload,
  accessTokenPayloadSchema,
} from './access-token-payload.js'
import {
  type ApiTokenPayload,
  apiTokenPayloadSchema,
} from './api-token-payload.js'

export type SignPayload = JwtPayload & { iss?: never }

export { Keyset }
export type {
  JwsAlgorithmSelection,
  JwtPayloadGetter,
  KeysetSignHeader,
  SignedJwt,
  VerifyOptions,
}

/**
 * Access and ephemeral tokens travel in an `Authorization` header: they are
 * only ever signed with a short algorithm (never ML-DSA).
 */
const HEADER_TOKEN_SELECTION: JwsAlgorithmSelection = { short: 'require' }

export class Signer {
  constructor(
    public readonly issuer: string,
    public readonly keyset: Keyset,
  ) {}

  async verify<C extends string = never>(
    token: SignedJwt,
    options: Omit<VerifyOptions<C>, 'issuer'>,
  ): Promise<VerifyResult<C> & { key: JwsKey }> {
    return this.keyset.verifyJwt<C>(token, {
      ...options,
      issuer: [this.issuer],
    })
  }

  public async sign(
    signHeader: KeysetSignHeader,
    payload: SignPayload | JwtPayloadGetter<SignPayload>,
    selection?: JwsAlgorithmSelection,
  ): Promise<SignedJwt> {
    return this.keyset.createJwt(
      signHeader,
      async (protectedHeader, key) => ({
        ...(typeof payload === 'function'
          ? await payload(protectedHeader, key)
          : payload),
        iss: this.issuer,
      }),
      selection,
    )
  }

  async createAccessToken(
    payload: OmitKey<AccessTokenPayload, 'iss'>,
  ): Promise<SignedJwt> {
    return this.sign(
      {
        // https://datatracker.ietf.org/doc/html/rfc9068#section-2.1
        alg: undefined,
        typ: 'at+jwt',
      },
      payload,
      HEADER_TOKEN_SELECTION,
    )
  }

  /**
   * @throws {JwtVerifyError} if the token is invalid, including a payload
   * that is not an access token's
   * @throws {JoseInternalError} if the keyset or the platform fails
   */
  async verifyAccessToken<C extends string = never>(
    token: SignedJwt,
    options?: Omit<VerifyOptions<C>, 'issuer' | 'typ' | 'audience'>,
  ): Promise<{
    protectedHeader: JwsHeader
    payload: RequiredKey<AccessTokenPayload, C>
  }> {
    const result = await this.verify<C>(token, {
      ...options,
      typ: 'at+jwt',
      // The resource server checks "aud" (see OAuthVerifier)
      audience: null,
    })
    return {
      protectedHeader: result.protectedHeader,
      payload: parseTokenPayload(
        accessTokenPayloadSchema,
        result.payload,
      ) as RequiredKey<AccessTokenPayload, C>,
    }
  }

  async createEphemeralToken(
    payload: OmitKey<ApiTokenPayload, 'iss' | 'aud' | 'iat'>,
  ): Promise<SignedJwt> {
    return this.sign(
      {
        alg: undefined,
        typ: 'at+jwt',
      },
      {
        ...payload,
        aud: `oauth-provider-api@${this.issuer}`,
        iat: dateToEpoch(),
      },
      HEADER_TOKEN_SELECTION,
    )
  }

  /**
   * @throws {JwtVerifyError} if the token is invalid, including a payload
   * that is not an ephemeral token's
   * @throws {JoseInternalError} if the keyset or the platform fails
   */
  async verifyEphemeralToken<C extends string = never>(
    token: SignedJwt,
    options?: Omit<VerifyOptions<C>, 'issuer' | 'audience' | 'typ'>,
  ): Promise<{
    protectedHeader: JwsHeader
    payload: RequiredKey<ApiTokenPayload, C>
  }> {
    const result = await this.verify<C>(token, {
      ...options,
      maxTokenAge: options?.maxTokenAge ?? EPHEMERAL_SESSION_MAX_AGE / 1e3,
      audience: `oauth-provider-api@${this.issuer}`,
      typ: 'at+jwt',
    })
    return {
      protectedHeader: result.protectedHeader,
      payload: parseTokenPayload(
        apiTokenPayloadSchema,
        result.payload,
      ) as RequiredKey<ApiTokenPayload, C>,
    }
  }
}

/**
 * Applies a token profile to the payload of a verified token. The payload is
 * the token's, so a mismatch is a token fault.
 *
 * @throws {JwtClaimError} if the payload does not match the profile
 */
function parseTokenPayload<S extends z.ZodTypeAny>(
  schema: S,
  payload: unknown,
): z.output<S> {
  const result = schema.safeParse(payload)
  if (result.success) return result.data

  const error: ZodError = result.error
  const claim = String(error.issues[0]?.path[0] ?? '')
  throw new JwtClaimError(
    `unexpected "${claim}" claim value`,
    claim,
    'invalid',
    {
      cause: error,
    },
  )
}
