import type { Redis } from 'ioredis'
import { HOUR } from '@atproto/common'
import { JwtVerifyError, jwksPubSchema, verifyJwtWithJwks } from '@atproto/jwk'
import { jwkPlatform } from '@atproto/jwk-node'
import {
  type ReplayManager,
  getVerifyAlgorithms,
} from '@atproto/oauth-provider/verifier'
import {
  type OAuthClientMetadata,
  oauthClientMetadataSchema,
} from '@atproto/oauth-types'
import {
  CLIENT_ATTESTATION_TYP,
  CLOCK_SKEW_SEC,
  SPACE_CREDENTIAL_MAX_AGE_SEC,
  SpaceTokenError,
  parseSpaceToken,
} from '@atproto/space'
import { type UriString, isValidUri } from '@atproto/syntax'
import { InvalidRequestError } from '@atproto/xrpc-server'
import { type Fetch, bindFetch } from '@atproto-labs/fetch'
import { CachedGetter, type GetterOptions } from '@atproto-labs/simple-store'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { SimpleStoreRedis } from '@atproto-labs/simple-store-redis'

type Jwks = ReturnType<typeof jwksPubSchema.parse>

const CACHE_TTL = 1 * HOUR

/**
 * Establishes which application is asking a space authority for a credential.
 *
 * The attestation is a `private_key_jwt` signed by the client's own
 * authentication key, so verifying it means resolving `iss` (the client_id) to
 * its `client-metadata.json`, fetching the JWKS that document publishes, and
 * checking the signature against the key its `kid` names. Skipping any of that
 * would leave a policy's `allowedApps` advisory rather than enforceable, since
 * the client_id is otherwise just a claim.
 */
export class ClientAttestationVerifier {
  private readonly metadata: CachedGetter<string, OAuthClientMetadata>
  private readonly jwks: CachedGetter<string, Jwks>

  constructor(
    safeFetch: Fetch,
    private readonly replayManager: ReplayManager,
    redis?: Redis,
  ) {
    const fetch = bindFetch(safeFetch)

    this.metadata = new CachedGetter<string, OAuthClientMetadata>(
      async (clientId, options) => {
        const json = await fetchJson(fetch, clientId, options)
        return oauthClientMetadataSchema.parse(json)
      },
      redis
        ? new SimpleStoreRedis(redis, {
            ttl: CACHE_TTL,
            keyPrefix: 'space-client-metadata:',
          })
        : new SimpleStoreMemory({ max: 500, ttl: CACHE_TTL }),
    )

    this.jwks = new CachedGetter<string, Jwks>(
      async (uri, options) => {
        const json = await fetchJson(fetch, uri, options)
        return jwksPubSchema.parse(json)
      },
      redis
        ? new SimpleStoreRedis(redis, {
            ttl: CACHE_TTL,
            keyPrefix: 'space-client-jwks:',
          })
        : new SimpleStoreMemory({ max: 500, ttl: CACHE_TTL }),
    )
  }

  /**
   * Returns the verified client_id. `expectedAud` is the space host the
   * attestation must be addressed to, so one minted for another authority
   * cannot be replayed here.
   */
  async verify(attestation: string, expectedAud: string): Promise<UriString> {
    const { payload } = parseAttestation(attestation)
    const clientId = payload.iss
    if (!isValidUri(clientId)) {
      throw new InvalidRequestError(
        `Client attestation issuer is not a client_id: ${clientId}`,
        'InvalidClientAttestation',
      )
    }

    const metadata = await this.metadata
      .get(clientId)
      .catch(invalid(`Could not resolve client metadata for "${clientId}"`))

    const keys = await this.resolveKeys(clientId, metadata)

    const { acceptableUntil } = await verifyJwtWithJwks(attestation, keys, {
      issuer: clientId,
      subject: clientId,
      audience: expectedAud,
      typ: CLIENT_ATTESTATION_TYP,
      algorithms: getVerifyAlgorithms(),
      // "maxLifetime" needs "iat", and bounds how long the jti is remembered
      requiredClaims: ['jti', 'iat', 'exp'],
      maxLifetime: SPACE_CREDENTIAL_MAX_AGE_SEC,
      // As much skew as the space stack allows a credential's "iat"
      clockTolerance: CLOCK_SKEW_SEC,
      platform: jwkPlatform,
    }).catch((err) => {
      if (err instanceof JwtVerifyError) {
        return invalid(`Invalid client attestation for "${clientId}"`)(err)
      }
      throw err
    })

    // Verify the signature before consuming the jti.
    const unique = await this.replayManager.uniqueSpaceToken(
      'attestation',
      clientId,
      payload.jti,
      acceptableUntil,
    )
    if (!unique) {
      throw new InvalidRequestError(
        `Client attestation for "${clientId}" has already been used`,
        'InvalidClientAttestation',
      )
    }

    return clientId
  }

  private async resolveKeys(
    clientId: string,
    metadata: OAuthClientMetadata,
  ): Promise<Jwks> {
    if (metadata.jwks) return metadata.jwks

    const uri = metadata.jwks_uri
    if (!uri) {
      throw new InvalidRequestError(
        `Client "${clientId}" publishes no keys to verify an attestation against`,
        'InvalidClientAttestation',
      )
    }

    // Fetched through our own cached getter so that the SSRF-guarded fetch and
    // the shared cache both apply.
    return this.jwks
      .get(uri)
      .catch(invalid(`Could not resolve client JWKS from "${uri}"`))
  }
}

function parseAttestation(attestation: string) {
  try {
    return parseSpaceToken('clientAttestation', attestation)
  } catch (err) {
    if (err instanceof SpaceTokenError) {
      return invalid(`Malformed client attestation: ${err.message}`)(err)
    }
    throw err
  }
}

const invalid =
  (message: string) =>
  (cause: unknown): never => {
    throw new InvalidRequestError(message, 'InvalidClientAttestation', {
      cause,
    })
  }

async function fetchJson(
  fetch: (req: Request) => Promise<Response>,
  url: string,
  options?: GetterOptions,
): Promise<unknown> {
  const res = await fetch(
    new Request(url, {
      headers: {
        accept: 'application/json',
        ...(options?.noCache ? { 'cache-control': 'no-cache' } : undefined),
      },
      signal: options?.signal,
      redirect: 'error',
    }),
  )
  if (!res.ok) {
    throw new Error(`Unexpected status ${res.status} fetching "${url}"`)
  }
  return res.json()
}
