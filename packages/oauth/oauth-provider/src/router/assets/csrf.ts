import type { IncomingMessage, ServerResponse } from 'node:http'
import createHttpError from 'http-errors'
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@atproto/oauth-provider-api'
import {
  type CookieSerializeOptions,
  getCookie,
  setCookie,
} from '../../lib/http/index.js'
import { randomHexId } from '../../lib/util/crypto.js'

const TOKEN_BYTE_LENGTH = 12
const TOKEN_LENGTH = TOKEN_BYTE_LENGTH * 2 // 2 hex chars per byte

// @NOTE Cookie based CSRF protection is redundant with session cookies using
// `SameSite` and could probably be removed in the future.
const CSRF_COOKIE_OPTIONS: Readonly<CookieSerializeOptions> = {
  expires: undefined, // "session" cookie
  secure: true,
  httpOnly: false, // Need to be accessible from JavaScript
  sameSite: 'lax',
  path: `/`,
}

// WebKit does not store a Secure cookie set over http://localhost, so an issuer
// served over plain http (local development) must not mark the cookie Secure.
// This mirrors the device cookies, which are Secure only when the issuer is not http:.
function csrfCookieOptions(secure: boolean): Readonly<CookieSerializeOptions> {
  return secure
    ? CSRF_COOKIE_OPTIONS
    : { ...CSRF_COOKIE_OPTIONS, secure: false }
}

async function generateCsrfToken() {
  return randomHexId(TOKEN_BYTE_LENGTH)
}

export async function setupCsrfToken(
  req: IncomingMessage,
  res: ServerResponse,
  secure = true,
): Promise<void> {
  const token = getCookieCsrf(req) || (await generateCsrfToken())

  // Refresh cookie (See Chrome's "Lax+POST" behavior)
  setCookie(res, CSRF_COOKIE_NAME, token, csrfCookieOptions(secure))
}

export async function validateCsrfToken(
  req: IncomingMessage,
  res: ServerResponse,
  secure = true,
) {
  const cookieValue = getCookieCsrf(req)
  const headerValue = getHeadersCsrf(req)

  // Refresh cookie (See Chrome's "Lax+POST" behavior), or set a new one,
  // allowing clients to retry with the new token.
  setCookie(
    res,
    CSRF_COOKIE_NAME,
    cookieValue || (await generateCsrfToken()),
    csrfCookieOptions(secure),
  )

  if (!headerValue) {
    throw createHttpError(400, `Missing CSRF header`)
  }
  if (!cookieValue) {
    throw createHttpError(400, `Missing CSRF cookie`)
  }
  if (cookieValue !== headerValue) {
    throw createHttpError(400, `CSRF mismatch`)
  }
}

export function getCookieCsrf(req: IncomingMessage) {
  const cookieValue = getCookie(req, CSRF_COOKIE_NAME)
  if (cookieValue?.length === TOKEN_LENGTH) {
    return cookieValue
  }
  return undefined
}

export function getHeadersCsrf(req: IncomingMessage) {
  const headerValue = req.headers[CSRF_HEADER_NAME]
  if (typeof headerValue === 'string' && headerValue.length === TOKEN_LENGTH) {
    return headerValue
  }
  return undefined
}
