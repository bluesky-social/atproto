import type { Signer } from '@atproto/crypto'
import {
  type ClientAttestationOpts,
  type UnsignedSpaceToken,
  buildClientAttestation,
  createClientAttestation,
} from '@atproto/space'

export type ClientAttestationProvider = (
  /** The space host the attestation is addressed to. */
  aud: string,
) => Promise<string>

export type ClientAttestationSigner =
  /** An `@atproto/crypto` keypair, which signs with its `jwtAlg` only. */
  | Signer
  /**
   * An `@atproto/jwk` `Keyset` (e.g. an OAuth client's `keyset`), which picks
   * the key, and the `alg` when the header has none.
   */
  | {
      createJwt: (
        header: UnsignedSpaceToken['header'] & { alg?: string },
        payload: UnsignedSpaceToken['payload'],
      ) => Promise<string>
    }

export type ClientAttestationOptions = {
  /** The signing key's `kid` in the client's JWKS. */
  kid?: string
  /**
   * The JWS algorithm to sign with. Without it, a `Keyset` picks one by its
   * own preference, which a space host may not accept (e.g. ML-DSA).
   */
  alg?: string
  /** @default 60 */
  expiresInSec?: number
}

/**
 * Provides attestations, for spaces that only grant access to specific apps,
 * on behalf of the OAuth client `clientId`. `signer` must hold a key published
 * in the client's JWKS.
 *
 * @throws {TypeError} if `signer` is a keypair that cannot sign with
 * `options.alg`
 *
 * @example
 * ```typescript
 * const reader = SpaceReader.openSpace(com.example.forum, spaceUri, {
 *   delegationTokenProvider: delegationTokenProviderFor(client.agent),
 *   clientAttestationProvider: clientAttestationProviderFor(clientId, keyset),
 * })
 * ```
 */
export function clientAttestationProviderFor(
  clientId: string,
  signer: ClientAttestationSigner,
  options?: ClientAttestationOptions,
): ClientAttestationProvider {
  const alg = options?.alg
  if (alg !== undefined && !('createJwt' in signer) && alg !== signer.jwtAlg) {
    throw new TypeError(`The keypair signs with ${signer.jwtAlg}, not ${alg}`)
  }
  return async (aud) => {
    const opts: ClientAttestationOpts = {
      clientId,
      aud,
      kid: options?.kid,
      expiresInSec: options?.expiresInSec,
    }
    if ('createJwt' in signer) {
      const { header, payload } = buildClientAttestation(opts)
      return signer.createJwt(
        alg === undefined ? header : { ...header, alg },
        payload,
      )
    }
    return createClientAttestation({ ...opts, keypair: signer })
  }
}

/**
 * Provides attestations, for spaces that only grant access to specific apps,
 * signed with the keys of a confidential OAuth client (such as an `OAuthClient`
 * from `@atproto/oauth-client`), with the algorithm it declares in its
 * `token_endpoint_auth_signing_alg` unless `options.alg` is set.
 *
 * @throws {TypeError} if `client` has no `keyset`
 *
 * @example
 * ```typescript
 * const reader = SpaceReader.openSpace(com.example.forum, spaceUri, {
 *   delegationTokenProvider: delegationTokenProviderFor(client.agent),
 *   clientAttestationProvider: clientAttestationProviderForOAuthClient(oauthClient),
 * })
 * ```
 */
export function clientAttestationProviderForOAuthClient(
  client: {
    clientMetadata: {
      client_id: string
      token_endpoint_auth_signing_alg?: string
    }
    keyset?: ClientAttestationSigner
  },
  options?: ClientAttestationOptions,
): ClientAttestationProvider {
  if (!client.keyset) {
    throw new TypeError('A client without keys cannot attest')
  }
  return clientAttestationProviderFor(
    client.clientMetadata.client_id,
    client.keyset,
    {
      ...options,
      alg:
        options?.alg ?? client.clientMetadata.token_endpoint_auth_signing_alg,
    },
  )
}
