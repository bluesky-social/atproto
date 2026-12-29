// Key and Keyset use TC39 decorators, which vitest's transform (oxc) does not
// lower: their tests live in ./tests and import the built package (tsc lowers
// them). Run `pnpm build` before these tests.
import {
  type Jwk,
  type JwtHeader,
  type JwtPayload,
  JwtVerifyError,
  Key,
  type SignedJwt,
  type VerifyOptions,
  type VerifyResult,
  unsafeDecodeJwt,
} from '@atproto/jwk'

const b64u = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * A key that "signs" with its own kid: enough to test how keys are matched and
 * selected, without any cryptography.
 */
export class DummyKey extends Key {
  async deriveJwkThumbprint(): Promise<string> {
    return `thumbprint:${this.kid}`
  }

  async createJwt(header: JwtHeader, payload: JwtPayload): Promise<SignedJwt> {
    return `${b64u(header)}.${b64u(payload)}.${b64u(this.kid ?? null)}`
  }

  async verifyJwt<C extends string = never>(
    token: SignedJwt,
    _options?: VerifyOptions<C>,
  ): Promise<VerifyResult<C>> {
    if (token.split('.')[2] !== b64u(this.kid ?? null)) {
      throw new JwtVerifyError('Invalid signature')
    }
    const { header, payload } = unsafeDecodeJwt(token)
    return { protectedHeader: header, payload } as VerifyResult<C>
  }
}

/**
 * A private P-256 JWK: only the presence of each member matters.
 */
export function dummyJwk(extra: Record<string, unknown> = {}): Jwk {
  return { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd', ...extra } as Jwk
}
