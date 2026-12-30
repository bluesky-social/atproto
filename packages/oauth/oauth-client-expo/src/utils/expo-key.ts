import { extractJktComponents } from '@atproto/oauth-client'
import {
  type Jwk,
  type JwtHeader,
  type JwtPayload,
  Key,
  type SignedJwt,
  type VerifyOptions,
  type VerifyResult,
} from '@atproto/oauth-client'
import type { NativeJwk } from '../ExpoAtprotoOAuthClientModule.js'
import { default as NativeModule } from '../ExpoAtprotoOAuthClientModule.js'

export class ExpoKey extends Key {
  async deriveJwkThumbprint(
    digestAlgorithm: 'sha256' | 'sha384' | 'sha512' = 'sha256',
  ): Promise<string> {
    return deriveJwkThumbprint(this.jwk, digestAlgorithm)
  }

  async createJwt(header: JwtHeader, payload: JwtPayload): Promise<SignedJwt> {
    return NativeModule.createJwt(
      JSON.stringify(header),
      JSON.stringify(payload),
      this.jwk as NativeJwk,
    )
  }

  async verifyJwt<C extends string = never>(
    token: SignedJwt,
    options: VerifyOptions<C> = {},
  ): Promise<VerifyResult<C>> {
    return NativeModule.verifyJwt(token, this.jwk as NativeJwk, options)
  }

  static async generate(algs: string[]): Promise<ExpoKey> {
    if (algs.includes('ES256')) {
      const jwk = await NativeModule.generatePrivateJwk('ES256')
      return new ExpoKey({ ...jwk, key_ops: ['sign'] })
    }

    throw TypeError(`No supported algorithm found in: ${algs.join(', ')}`)
  }
}

async function deriveJwkThumbprint(
  jwk: Jwk,
  digestAlgorithm: 'sha256' | 'sha384' | 'sha512' = 'sha256',
) {
  const components = extractJktComponents(jwk)
  const data = new TextEncoder().encode(JSON.stringify(components))
  const digest = await NativeModule.digest(data, digestAlgorithm)
  return base64UrlEncode(digest)
}

function base64UrlEncode(data: Uint8Array) {
  // @NOTE Expo likely has poor support for Uint8Array.prototype.toBase64
  return btoa(String.fromCharCode(...data))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}
