import assert from 'node:assert'
import * as ui8 from 'uint8arrays'
import * as crypto from '@atproto/crypto'
import { type JwsKey, decodeJwtUnverified } from '@atproto/jwk'
import { AuthScope } from '../../auth-scope.js'
import type { AccountDb } from '../db/index.js'
import type { AppPassDescript } from './password.js'

export type AuthToken = {
  scope: AuthScope
  sub: string
  exp: number
}

export type RefreshToken = AuthToken & { scope: AuthScope.Refresh; jti: string }

const ACCESS_TOKEN_EXPIRES_IN_SEC = 2 * 60 * 60 // 120 minutes
const REFRESH_TOKEN_EXPIRES_IN_SEC = 90 * 24 * 60 * 60 // 90 days

export const createTokens = async (opts: {
  did: string
  jwtKey: JwsKey
  serviceDid: string
  scope?: AuthScope
  jti?: string
  expiresInSec?: number
}) => {
  const { did, jwtKey, serviceDid, scope, jti, expiresInSec } = opts
  const [accessJwt, refreshJwt] = await Promise.all([
    createAccessToken({ did, jwtKey, serviceDid, scope, expiresInSec }),
    createRefreshToken({ did, jwtKey, serviceDid, jti, expiresInSec }),
  ])
  return { accessJwt, refreshJwt }
}

export const createAccessToken = (opts: {
  did: string
  jwtKey: JwsKey
  serviceDid: string
  scope?: AuthScope
  /** Seconds from "iat" to "exp" */
  expiresInSec?: number
}): Promise<string> => {
  const {
    did,
    jwtKey,
    serviceDid,
    scope = AuthScope.Access,
    expiresInSec = ACCESS_TOKEN_EXPIRES_IN_SEC,
  } = opts
  const iat = Math.floor(Date.now() / 1000)
  return jwtKey.createJwt(
    {
      typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
      alg: 'HS256', // only symmetric keys supported
    },
    { scope, aud: serviceDid, sub: did, iat, exp: iat + expiresInSec },
  )
}

export const createRefreshToken = (opts: {
  did: string
  jwtKey: JwsKey
  serviceDid: string
  jti?: string
  /** Seconds from "iat" to "exp" */
  expiresInSec?: number
}): Promise<string> => {
  const {
    did,
    jwtKey,
    serviceDid,
    jti = getRefreshTokenId(),
    expiresInSec = REFRESH_TOKEN_EXPIRES_IN_SEC,
  } = opts
  const iat = Math.floor(Date.now() / 1000)
  return jwtKey.createJwt(
    {
      typ: 'refresh+jwt',
      alg: 'HS256', // only symmetric keys supported
    },
    {
      scope: AuthScope.Refresh,
      aud: serviceDid,
      sub: did,
      jti,
      iat,
      exp: iat + expiresInSec,
    },
  )
}

// @NOTE unsafe for verification, should only be used w/ direct output from createRefreshToken() or createTokens()
export const decodeRefreshToken = (jwt: string) => {
  // Not mapped to a 4xx: the token is our own output, so a failure is a bug.
  const { payload } = decodeJwtUnverified(jwt)
  assert.ok(payload.scope === AuthScope.Refresh, 'not a refresh token')
  return payload as RefreshToken
}

export const storeRefreshToken = async (
  db: AccountDb,
  payload: RefreshToken,
  appPassword: AppPassDescript | null,
) => {
  const [result] = await db.executeWithRetry(
    db.db
      .insertInto('refresh_token')
      .values({
        id: payload.jti,
        did: payload.sub,
        appPasswordName: appPassword?.name,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
      })
      .onConflict((oc) => oc.doNothing()), // E.g. when re-granting during a refresh grace period
  )
  return result
}

export const getRefreshToken = async (db: AccountDb, id: string) => {
  const res = await db.db
    .selectFrom('refresh_token')
    .leftJoin('app_password', (join) =>
      join
        .onRef('app_password.did', '=', 'refresh_token.did')
        .onRef('app_password.name', '=', 'refresh_token.appPasswordName'),
    )
    .where('id', '=', id)
    .selectAll('refresh_token')
    .select('app_password.privileged')
    .executeTakeFirst()
  if (!res) return null
  const { did, expiresAt, appPasswordName, nextId, privileged } = res
  return {
    id,
    did,
    expiresAt,
    nextId,
    appPassword: appPasswordName
      ? {
          name: appPasswordName,
          privileged: privileged === 1 ? true : false,
        }
      : null,
  }
}

export const deleteExpiredRefreshTokens = async (
  db: AccountDb,
  did: string,
  now: string,
) => {
  await db.executeWithRetry(
    db.db
      .deleteFrom('refresh_token')
      .where('did', '=', did)
      .where('expiresAt', '<=', now),
  )
}

export const addRefreshGracePeriod = async (
  db: AccountDb,
  opts: {
    id: string
    expiresAt: string
    nextId: string
  },
) => {
  const { id, expiresAt, nextId } = opts
  const [res] = await db.executeWithRetry(
    db.db
      .updateTable('refresh_token')
      .where('id', '=', id)
      .where((eb) =>
        eb.or([eb('nextId', 'is', null), eb('nextId', '=', nextId)]),
      )
      .set({ expiresAt, nextId })
      .returningAll(),
  )
  if (!res) {
    throw new ConcurrentRefreshError()
  }
}

export const revokeRefreshToken = async (db: AccountDb, id: string) => {
  const [{ numDeletedRows }] = await db.executeWithRetry(
    db.db.deleteFrom('refresh_token').where('id', '=', id),
  )
  return numDeletedRows > 0
}

export const revokeRefreshTokensByDid = async (db: AccountDb, did: string) => {
  const [{ numDeletedRows }] = await db.executeWithRetry(
    db.db.deleteFrom('refresh_token').where('did', '=', did),
  )
  return numDeletedRows > 0
}

export const revokeAppPasswordRefreshToken = async (
  db: AccountDb,
  did: string,
  appPassName: string,
) => {
  const [{ numDeletedRows }] = await db.executeWithRetry(
    db.db
      .deleteFrom('refresh_token')
      .where('did', '=', did)
      .where('appPasswordName', '=', appPassName),
  )

  return numDeletedRows > 0
}

export const getRefreshTokenId = () => {
  return ui8.toString(crypto.randomBytes(32), 'base64')
}

export const formatScope = (
  appPassword: AppPassDescript | null,
  isSoftDeleted?: boolean,
): AuthScope => {
  if (isSoftDeleted) return AuthScope.Takendown
  if (!appPassword) return AuthScope.Access
  return appPassword.privileged
    ? AuthScope.AppPassPrivileged
    : AuthScope.AppPass
}

export class ConcurrentRefreshError extends Error {}
