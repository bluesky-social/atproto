/*
  How AppView verifies auth:
  1. `standardRead`, `standardWriteService`, `standardReadOptional`: called by app clients or 3p labelers. Service JWT signed with the user's account key (or with a third-party labeler's label key),
      an entryway session token, or a BSG token carrying the scope in the verifier's name (`read` or `write:service`).
    - Used across `app.bsky.*`.
  2. `internal`: called by internal services. Token signed with the secret configured for the service named by `iss`. `sub` is the user's DID, when the call is for a user.
    - Used across `internal.bsky.*`, and possibly some other route that existed before the `internal.bsky.*` pattern.
  3. `modService`: called by Ozone. Service JWT signed with its labeler key.
    - Used in ad-hoc endpoints. Ideally, we'd have some NSID pattern for mod-service only, and separated routes from app-facing routes.

  Optional variants allow anonymous requests.
*/
import crypto, { type KeyObject } from 'node:crypto'
import { secp256k1 } from '@noble/curves/secp256k1'
import type express from 'express'
import * as jose from 'jose'
import * as ui8 from 'uint8arrays'
import { SECP256K1_JWT_ALG, parseDidKey } from '@atproto/crypto'
import { type DidString, isDidString } from '@atproto/lex-schema'
import {
  AuthRequiredError,
  ForbiddenError,
  type VerifySignatureWithKeyFn,
  cryptoVerifySignatureWithKey,
  extractUrlNsid,
  parseReqNsid,
  verifyJwt as verifyServiceJwt,
} from '@atproto/xrpc-server'
import {
  Code,
  type DataPlaneClient,
  getKeyAsDidKey,
  isDataplaneError,
  unpackIdentityKeys,
} from '../data-plane/index.js'
import type { GetIdentityByDidResponse } from '../proto/bsky_pb.js'
import { type AuthVerifierName, events } from '../telemetry/events.js'

type ReqCtx = {
  req: express.Request
}

type StandardAuthOpts = {
  skipAudCheck?: boolean
  lxmCheck?: (method?: string) => boolean
}

type ScopedStandardAuthOpts = StandardAuthOpts & {
  scope: BsgScope
  requireUser: boolean
}

type BsgScope = 'read' | 'write:service'

type ServiceJwtCredsBuilder<T> = (
  issuer: ServiceJwtIssuer,
  aud: string,
  token: string,
  opts: StandardAuthOpts,
) => T

type NullOutput = {
  credentials: {
    type: 'none'
    iss: null
  }
}

type StandardOutput = {
  credentials: {
    type: 'standard'
    /** @note we don't validate this to be a {@link DidString} (we might want to in the future) */
    aud: string
    iss: DidString
    /** The service JWT from the user's PDS: wrapped in BSG's token as `service_auth`, or sent directly. Undefined for entryway session tokens and for BSG tokens without `service_auth` (OAuth). */
    serviceJwt?: string
  }
}

type InternalOutput = {
  credentials: {
    type: 'internal'
    /** Name of the internal service, such as `chat` */
    iss: string
    sub: DidString | null
  }
}

type ParsedCreds = {
  viewer: StandardOutput['credentials']['iss'] | null
  includeTakedowns: boolean
  include3pBlocks: boolean
  canPerformTakedown: boolean
  isModService: boolean
  skipViewerBlocks: boolean
}

type ModServiceOutput = {
  credentials: {
    type: 'mod_service'
    aud: DidString
    iss: DidString
  }
}

const ALLOWED_AUTH_SCOPES = new Set([
  'com.atproto.access',
  'com.atproto.appPass',
  'com.atproto.appPassPrivileged',
])

type AuthVerifierOpts = {
  ownDid: DidString
  alternateAudienceDids: DidString[]
  modServiceDid: DidString
  entrywayJwtPublicKey?: KeyObject
  bsgJwtSecret?: Uint8Array
  internalServiceSecrets?: Record<string, Uint8Array>
}

export class AuthVerifier {
  public ownDid: DidString
  public standardAudienceDids: Set<DidString>
  public modServiceDid: DidString
  private entrywayJwtPublicKey?: KeyObject
  private bsgJwtSecret?: Uint8Array
  private internalServiceSecrets: Map<string, Uint8Array>

  constructor(
    public dataplane: DataPlaneClient,
    opts: AuthVerifierOpts,
  ) {
    this.ownDid = opts.ownDid
    this.standardAudienceDids = new Set([
      opts.ownDid,
      ...opts.alternateAudienceDids,
    ])
    this.modServiceDid = opts.modServiceDid
    this.entrywayJwtPublicKey = opts.entrywayJwtPublicKey
    this.bsgJwtSecret = opts.bsgJwtSecret
    this.internalServiceSecrets = new Map(
      Object.entries(opts.internalServiceSecrets ?? {}),
    )
  }

  // #region Auth-verification methods.

  // `scope` is the scope required from BSG tokens. With `requireUser`, a
  // request without a user is rejected inside the try, so it's counted as a
  // failure.
  private standardOrModServiceOptionalParameterized<
    T extends StandardOutput | ModServiceOutput,
  >(
    opts: ScopedStandardAuthOpts & { requireUser: true },
    buildServiceJwtCreds: ServiceJwtCredsBuilder<T>,
  ): (ctx: ReqCtx) => Promise<StandardOutput | T>
  private standardOrModServiceOptionalParameterized<
    T extends StandardOutput | ModServiceOutput,
  >(
    opts: ScopedStandardAuthOpts & { requireUser: false },
    buildServiceJwtCreds: ServiceJwtCredsBuilder<T>,
  ): (ctx: ReqCtx) => Promise<StandardOutput | T | NullOutput>
  private standardOrModServiceOptionalParameterized<
    T extends StandardOutput | ModServiceOutput,
  >(
    opts: ScopedStandardAuthOpts,
    buildServiceJwtCreds: ServiceJwtCredsBuilder<T>,
  ) {
    return async (ctx: ReqCtx): Promise<StandardOutput | T | NullOutput> => {
      let verifier: AuthVerifierName = 'standard'
      let did: string | undefined
      let appPassword: boolean | undefined
      let iat: number | undefined
      let err: unknown
      try {
        if (isBearerToken(ctx.req)) {
          // @NOTE temporarily accept entryway session tokens to shed load from PDS instances
          const token = bearerTokenFromReq(ctx.req)
          if (!token) {
            throw new AuthRequiredError('missing jwt', 'MissingJwt')
          }
          let header: jose.ProtectedHeaderParameters
          try {
            header = jose.decodeProtectedHeader(token)
          } catch {
            throw new AuthRequiredError('Malformed token', 'InvalidToken')
          }
          if (header.typ === BSG_JWT_TYP) {
            verifier = 'bsg'
            // await so a rejection is caught below and logged as a failure
            return await this.bsg(ctx, token, opts.scope, opts.requireUser)
          }
          if (header.typ === 'at+jwt') {
            verifier = 'entrywaySession'
            // Claimed session, for logging. Only trusted once entrywaySession() succeeds.
            ;({ did, appPassword, iat } = claimedSession(token))
            // we should never use entryway session tokens in the case of flexible auth audiences (namely in the case of getFeed)
            if (opts.skipAudCheck) {
              throw new AuthRequiredError('Malformed token', 'InvalidToken')
            }
            // await so a rejection is caught below and logged as a failure
            return await this.entrywaySession(token)
          }

          const { issuer, aud } = await this.verifyServiceJwt(ctx, token, {
            lxmCheck: opts.lxmCheck,
            aud: null,
          })
          const creds = buildServiceJwtCreds(issuer, aud, token, opts)
          if (creds.credentials.type === 'mod_service') {
            verifier = 'modService'
          }
          return creds
        } else {
          if (opts.requireUser) {
            throw new AuthRequiredError(undefined, 'AuthMissing')
          }
          verifier = 'anonymous'
          return this.nullCreds()
        }
      } catch (e) {
        err = e
        throw e
      } finally {
        events.authVerifierRequest(verifier, {
          did,
          appPassword,
          iat,
          method: extractUrlNsid(ctx.req.originalUrl),
          userAgent: ctx.req.headers['user-agent'],
          origin: ctx.req.headers.origin,
          err,
        })
      }
    }
  }

  standardReadOptional = (opts: StandardAuthOpts = {}) =>
    this.standardOrModServiceOptionalParameterized(
      { ...opts, scope: 'read', requireUser: false },
      this.standardCreds,
    )

  standardRead = (opts: StandardAuthOpts = {}) =>
    this.standardOrModServiceOptionalParameterized(
      { ...opts, scope: 'read', requireUser: true },
      this.standardCreds,
    )

  standardWriteService = (opts: StandardAuthOpts = {}) =>
    this.standardOrModServiceOptionalParameterized(
      { ...opts, scope: 'write:service', requireUser: true },
      this.standardCreds,
    )

  internal = async (ctx: ReqCtx): Promise<InternalOutput> => {
    events.authVerifierRequest('internal')
    return this.internalService(ctx)
  }

  modService = async (reqCtx: ReqCtx): Promise<ModServiceOutput> => {
    events.authVerifierRequest('modService')
    const token = bearerTokenFromReq(reqCtx.req)
    const aud = this.ownDid
    const { issuer } = await this.verifyServiceJwt(reqCtx, token, {
      aud,
      // Ozone's account key authenticates as a user.
      expectedIssuer: {
        did: this.modServiceDid,
        fragment: LABELER_ISSUER_FRAGMENT,
      },
    })
    return this.modServiceCreds(issuer.did, aud)
  }

  /**
   * @deprecated Mod service needs should get dedicated endpoints.
   * They can share internal code with related app-facing endpoints.
   */
  standardOrModService = () =>
    this.standardOrModServiceOptionalParameterized(
      { scope: 'read', requireUser: true },
      this.standardOrModServiceCreds,
    )

  /**
   * @deprecated Mod service needs should get dedicated endpoints.
   * They can share internal code with related app-facing endpoints.
   */
  standardOrModServiceOptional = () =>
    this.standardOrModServiceOptionalParameterized(
      { scope: 'read', requireUser: false },
      this.standardOrModServiceCreds,
    )

  // #endregion

  // #region Credential parsing.

  parseCreds(
    creds: StandardOutput | InternalOutput | ModServiceOutput | NullOutput,
  ): ParsedCreds {
    const { credentials } = creds
    const isInternal = credentials.type === 'internal'
    const isModService = credentials.type === 'mod_service'

    // The mod service's viewer is Ozone's DID, and the AppView skips the viewer's blocks.
    // This is debatable: the mod service isn't a user, so it could have no viewer.
    const viewer = isInternal ? credentials.sub : credentials.iss

    const privileged = isInternal || isModService

    return {
      viewer,
      includeTakedowns: privileged,
      include3pBlocks: privileged,
      canPerformTakedown: privileged,
      isModService,
      skipViewerBlocks: isModService,
    }
  }

  // #endregion

  // #region Helpers.

  // @NOTE this auth verifier method is not recommended to be implemented by most appviews
  // this is a short term fix to remove proxy load from Bluesky's PDS and in line with possible
  // future plans to have the client talk directly with the appview
  private entrywaySession = async (
    token: string | null,
  ): Promise<StandardOutput> => {
    if (!token) {
      throw new AuthRequiredError(undefined, 'AuthMissing')
    }

    // if entryway jwt key not configured then do not parsed these tokens
    if (!this.entrywayJwtPublicKey) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }

    const res = await jose
      .jwtVerify(token, this.entrywayJwtPublicKey)
      .catch((err) => {
        if (err?.['code'] === 'ERR_JWT_EXPIRED') {
          throw new AuthRequiredError('Token has expired', 'ExpiredToken')
        }
        throw new AuthRequiredError(
          'Token could not be verified',
          'InvalidToken',
        )
      })

    const { sub, aud, scope, cnf } = res.payload
    if (typeof cnf !== 'undefined') {
      // Proof-of-Possession (PoP) tokens are not allowed here
      // https://www.rfc-editor.org/rfc/rfc7800.html
      throw new AuthRequiredError(
        'Malformed token: DPoP not supported',
        'InvalidToken',
      )
    }
    if (typeof sub !== 'string' || !sub.startsWith('did:')) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    } else if (
      typeof aud !== 'string' ||
      !aud.startsWith('did:web:') ||
      !aud.endsWith('.bsky.network')
    ) {
      throw new AuthRequiredError('Bad token aud', 'InvalidToken')
    } else if (typeof scope !== 'string' || !ALLOWED_AUTH_SCOPES.has(scope)) {
      throw new AuthRequiredError('Bad token scope', 'InvalidToken')
    }

    return this.entrywaySessionCreds(sub as DidString)
  }

  // BSG token, issued by BSG for the requests it forwards. Without `sub`, the
  // request is anonymous.
  private bsg = async (
    reqCtx: ReqCtx,
    token: string,
    scope: BsgScope,
    requireUser: boolean,
  ): Promise<StandardOutput | NullOutput> => {
    if (!this.bsgJwtSecret) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }

    const payload = await this.verifyHmacJwt(reqCtx, token, this.bsgJwtSecret, {
      typ: BSG_JWT_TYP,
      issuer: BSG_JWT_ISSUER,
      audience: BSG_JWT_AUDIENCE,
    })
    // Before the scope check: a logged-out user's token only has the read
    // scope, and they need to log in, not a different scope.
    if (requireUser && payload.sub === undefined) {
      throw new AuthRequiredError(undefined, 'AuthMissing')
    }
    if (!Array.isArray(payload.scopes) || !payload.scopes.includes(scope)) {
      throw new ForbiddenError(
        `token lacks required scope: ${scope}`,
        'InsufficientScope',
      )
    }
    if (payload.sub === undefined) {
      return this.nullCreds()
    }
    if (!isDidString(payload.sub)) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }
    return this.bsgCreds(payload.sub, payload.service_auth)
  }

  // Token signed by an internal service, such as Chat, with the secret
  // configured for it.
  private internalService = async (reqCtx: ReqCtx): Promise<InternalOutput> => {
    const token = bearerTokenFromReq(reqCtx.req)
    if (!token) throw new AuthRequiredError(undefined, 'AuthMissing')

    let issuer: unknown
    try {
      issuer = jose.decodeJwt(token).iss
    } catch {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }
    if (typeof issuer !== 'string') {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }
    const secret = this.internalServiceSecrets.get(issuer)
    if (!secret) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }

    const payload = await this.verifyHmacJwt(reqCtx, token, secret, {
      typ: INTERNAL_JWT_TYP,
      issuer,
      audience: INTERNAL_JWT_AUDIENCE,
    })
    if (payload.sub !== undefined && !isDidString(payload.sub)) {
      throw new AuthRequiredError('Malformed token', 'InvalidToken')
    }
    events.internalAuthVerified(issuer)
    return this.internalCreds(issuer, payload.sub ?? null)
  }

  // Verifies tokens signed with a shared secret.
  private async verifyHmacJwt(
    reqCtx: ReqCtx,
    token: string,
    secret: Uint8Array,
    opts: { typ: string; issuer: string; audience: string },
  ): Promise<jose.JWTPayload> {
    const { payload } = await jose
      .jwtVerify(token, secret, {
        algorithms: ['HS256'],
        typ: opts.typ,
        issuer: opts.issuer,
        audience: opts.audience,
        requiredClaims: ['exp', 'lxm'],
      })
      .catch((err) => {
        if (err?.['code'] === 'ERR_JWT_EXPIRED') {
          throw new AuthRequiredError('Token has expired', 'ExpiredToken')
        }
        throw new AuthRequiredError(
          'Token could not be verified',
          'InvalidToken',
        )
      })

    const lxm = parseReqNsid(reqCtx.req)
    if (payload.lxm !== lxm) {
      throw new AuthRequiredError(
        `bad jwt lexicon method ("lxm"). must match: ${lxm}`,
        'BadJwtLexiconMethod',
      )
    }
    return payload
  }

  private async verifyServiceJwt(
    reqCtx: ReqCtx,
    jwtStr: string | null,
    opts: {
      expectedIssuer?: ServiceJwtIssuer
      aud: string | null
      lxmCheck?: (method?: string) => boolean
    },
  ) {
    const { expectedIssuer } = opts
    let parsedIssuer: ServiceJwtIssuer | undefined
    const getSigningKey = async (
      iss: string,
      _forceRefresh: boolean, // @TODO consider propagating to dataplane
    ): Promise<string> => {
      // verifyJwt can retry the key lookup for the same issuer.
      const issuer = (parsedIssuer ??= parseServiceJwtIssuer(iss))
      if (
        expectedIssuer &&
        (issuer.did !== expectedIssuer.did ||
          issuer.fragment !== expectedIssuer.fragment)
      ) {
        throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
      }
      const { did } = issuer
      const keyId = getServiceJwtSigningKeyId(issuer)
      let identity: GetIdentityByDidResponse
      try {
        identity = await this.dataplane.getIdentityByDid({ did })
      } catch (err) {
        if (isDataplaneError(err, Code.NotFound)) {
          throw new AuthRequiredError('identity unknown')
        }
        throw err
      }
      const keys = unpackIdentityKeys(identity.keys)
      const didKey = getKeyAsDidKey(keys, { id: keyId })
      if (!didKey) {
        throw new AuthRequiredError('missing or bad key')
      }
      return didKey
    }
    const assertLxmCheck = () => {
      const lxm = parseReqNsid(reqCtx.req)
      if (
        (opts.lxmCheck && !opts.lxmCheck(payload.lxm)) ||
        (!opts.lxmCheck && payload.lxm !== lxm)
      ) {
        throw new AuthRequiredError(
          payload.lxm !== undefined
            ? `bad jwt lexicon method ("lxm"). must match: ${lxm}`
            : `missing jwt lexicon method ("lxm"). must match: ${lxm}`,
          'BadJwtLexiconMethod',
        )
      }
    }

    if (!jwtStr) {
      throw new AuthRequiredError('missing jwt', 'MissingJwt')
    }
    // if validating additional scopes, skip scope check in initial validation & follow up afterwards
    const payload = await verifyServiceJwt(
      jwtStr,
      opts.aud,
      null,
      getSigningKey,
      verifySignatureWithKey,
    )
    assertLxmCheck()

    if (!parsedIssuer) {
      throw new AuthRequiredError('jwt iss is not a valid did', 'BadJwtIss')
    }
    return { issuer: parsedIssuer, aud: payload.aud }
  }

  private isModServiceIssuer(issuer: ServiceJwtIssuer): boolean {
    return (
      issuer.did === this.modServiceDid &&
      issuer.fragment === LABELER_ISSUER_FRAGMENT
    )
  }

  // #endregion

  // #region Credential builders.

  private bsgCreds(iss: DidString, serviceAuth: unknown): StandardOutput {
    return {
      credentials: {
        type: 'standard',
        aud: this.ownDid,
        iss,
        // From atproto-proxy, has a service JWT. From oauth, it doesn't have a service JWT.
        serviceJwt: typeof serviceAuth === 'string' ? serviceAuth : undefined,
      },
    }
  }

  private entrywaySessionCreds(iss: DidString): StandardOutput {
    return { credentials: { type: 'standard', aud: this.ownDid, iss } }
  }

  private standardCreds: ServiceJwtCredsBuilder<StandardOutput> = (
    issuer,
    aud,
    token,
    opts,
  ) => {
    if (
      !opts.skipAudCheck &&
      !(this.standardAudienceDids as Set<string>).has(aud)
    ) {
      throw badJwtAudience()
    }
    if (this.isModServiceIssuer(issuer)) {
      throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
    }

    return {
      credentials: {
        type: 'standard',
        iss: issuer.did,
        aud,
        serviceJwt: token,
      },
    }
  }

  private modServiceCreds(iss: DidString, aud: DidString): ModServiceOutput {
    return { credentials: { type: 'mod_service', aud, iss } }
  }

  private internalCreds(iss: string, sub: DidString | null): InternalOutput {
    return { credentials: { type: 'internal', iss, sub } }
  }

  private standardOrModServiceCreds: ServiceJwtCredsBuilder<
    StandardOutput | ModServiceOutput
  > = (issuer, aud, token, opts) => {
    if (!this.isModServiceIssuer(issuer)) {
      return this.standardCreds(issuer, aud, token, opts)
    }
    if (aud !== this.ownDid) {
      throw badJwtAudience()
    }
    return this.modServiceCreds(issuer.did, aud)
  }

  private nullCreds(): NullOutput {
    return {
      credentials: {
        type: 'none',
        iss: null,
      },
    }
  }

  // #endregion
}

function badJwtAudience(): AuthRequiredError {
  return new AuthRequiredError(
    'jwt audience does not match service did',
    'BadJwtAudience',
  )
}

const BEARER = 'Bearer '

const BSG_JWT_TYP = 'bsg+jwt'
const BSG_JWT_ISSUER = 'bsg'
const BSG_JWT_AUDIENCE = 'bsky'
const INTERNAL_JWT_TYP = 'internal+jwt'
const INTERNAL_JWT_AUDIENCE = 'bsky'

const isBearerToken = (req: express.Request): boolean => {
  return req.headers.authorization?.startsWith(BEARER) ?? false
}

const bearerTokenFromReq = (req: express.Request): string | null => {
  const header = req.headers.authorization || ''
  if (!header.startsWith(BEARER)) return null
  return header.slice(BEARER.length).trim()
}

const ACCOUNT_ISSUER_FRAGMENT = 'atproto'
const LABELER_ISSUER_FRAGMENT = 'atproto_labeler'

const SIGNING_KEY_ID_BY_FRAGMENT = {
  [ACCOUNT_ISSUER_FRAGMENT]: 'atproto',
  [LABELER_ISSUER_FRAGMENT]: 'atproto_label',
} as const

type ServiceJwtIssuer = {
  did: DidString
  fragment?: keyof typeof SIGNING_KEY_ID_BY_FRAGMENT
}

export function parseServiceJwtIssuer(iss: string): ServiceJwtIssuer {
  const [did, fragment, extra] = iss.split('#')
  if (extra !== undefined || fragment === '' || !isDidString(did)) {
    throw new AuthRequiredError('jwt iss is not a valid did', 'BadJwtIss')
  }
  if (fragment === undefined) return { did }
  if (
    fragment === ACCOUNT_ISSUER_FRAGMENT ||
    fragment === LABELER_ISSUER_FRAGMENT
  ) {
    return { did, fragment }
  }
  throw new AuthRequiredError(
    `unsupported jwt iss service id: #${fragment}`,
    'BadJwtIss',
  )
}

export function getServiceJwtSigningKeyId(issuer: ServiceJwtIssuer): string {
  return SIGNING_KEY_ID_BY_FRAGMENT[issuer.fragment ?? ACCOUNT_ISSUER_FRAGMENT]
}

const claimedSession = (
  token: string | null,
): { did?: string; appPassword?: boolean; iat?: number } => {
  if (!token) return {}
  try {
    const { sub, scope, iat } = jose.decodeJwt(token)
    return {
      did: typeof sub === 'string' ? sub : undefined,
      appPassword:
        scope === 'com.atproto.appPass' ||
        scope === 'com.atproto.appPassPrivileged',
      iat: typeof iat === 'number' ? iat : undefined,
    }
  } catch {
    return {}
  }
}

const createSecp256k1KeyObject = (
  publicKey: Uint8Array | string,
): KeyObject => {
  // accepts compressed or uncompressed keys; validates the point is on-curve
  const point = secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false)
  return crypto.createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'secp256k1',
      x: ui8.toString(point.subarray(1, 33), 'base64url'),
      y: ui8.toString(point.subarray(33, 65), 'base64url'),
    },
  })
}

export const createPublicKeyObject = (publicKeyHex: string): KeyObject => {
  return createSecp256k1KeyObject(publicKeyHex)
}

const verifySig = (
  publicKey: Uint8Array,
  data: Uint8Array,
  sig: Uint8Array,
) => {
  const key = createSecp256k1KeyObject(publicKey)

  return crypto.verify(
    'sha256',
    data,
    {
      key,
      dsaEncoding: 'ieee-p1363',
    },
    sig,
  )
}

const verifySignatureWithKey: VerifySignatureWithKeyFn = async (
  didKey: string,
  msgBytes: Uint8Array,
  sigBytes: Uint8Array,
  alg: string,
) => {
  if (alg === SECP256K1_JWT_ALG) {
    const parsed = parseDidKey(didKey)
    if (alg !== parsed.jwtAlg) {
      throw new Error(`Expected key alg ${alg}, got ${parsed.jwtAlg}`)
    }

    return verifySig(parsed.keyBytes, msgBytes, sigBytes)
  }

  return cryptoVerifySignatureWithKey(didKey, msgBytes, sigBytes, alg)
}
