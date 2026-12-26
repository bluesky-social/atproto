import { PlcClientError } from '@did-plc/lib'
import type { ErrorRequestHandler } from 'express'
import { OAuthError } from '@atproto/oauth-provider/errors'
import { ResponseType, XRPCError } from '@atproto/xrpc-server'
import { RequestLimitExceededError } from '@atproto-labs/fetch-node'
import { httpLogger as log } from './logger.js'
import { extractErrorCause } from './util/error.js'

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // @NOTE we are not calling express' default error handler and are handling
  // the response ourselves by logging the error and sending a structured
  // (JSON) response.

  log.error({ err }, 'unexpected internal server error')

  if (res.destroyed) return
  if (res.headersSent) return res.destroy()

  const { headers, type, payload } = errorParser(err)

  if (headers) {
    const exposed = new Set<string>()

    for (const [rawName, value] of headers) {
      const name = rawName.toLowerCase()
      if (name === 'access-control-expose-headers') {
        for (const listed of value.split(',')) {
          const str = listed.trim().toLowerCase()
          if (str) exposed.add(str)
        }
      } else if (name === 'set-cookie') {
        res.appendHeader(name, value)
      } else {
        res.appendHeader(name, value)
        exposed.add(name)
      }
    }

    if (exposed.size > 0) {
      res.appendHeader(
        'Access-Control-Expose-Headers',
        Array.from(exposed).join(', '),
      )
    }
  }

  res.status(type).json(payload)
}

export function errorParser(err: unknown): XRPCError {
  // These are typically caused by the request limiter rejecting a request to an
  // upstream service due to rate limits.
  const exceeded = extractErrorCause(err, RequestLimitExceededError)
  if (exceeded) {
    const headers = new Headers()
    headers.set(
      'retry-after',
      String(1 + Math.max(0, Math.floor(exceeded.retryAfterMs / 1000))),
    )
    return new XRPCError(
      ResponseType.NotEnoughResources,
      'Too many requests to the upstream service',
      undefined,
      { cause: err, headers },
    )
  }

  if (err instanceof OAuthError) {
    return new XRPCError(err.status, err.error_description, err.error, {
      cause: err,
      // @NOTE Headers supports iterable but types disagree
      headers: new Headers(Array.from(err.getResponseHeaders())),
    })
  }

  if (err instanceof PlcClientError) {
    const payloadMessage =
      typeof err.data === 'object' &&
      err.data != null &&
      'message' in err.data &&
      typeof err.data.message === 'string' &&
      err.data.message

    const type =
      err.status >= 500
        ? ResponseType.UpstreamFailure
        : ResponseType.InvalidRequest

    return new XRPCError(
      type,
      payloadMessage || 'Unable to perform PLC operation',
    )
  }

  return XRPCError.fromError(err)
}
