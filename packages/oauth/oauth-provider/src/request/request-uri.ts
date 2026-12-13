import { z } from 'zod'
import { InvalidRequestError } from '../errors/invalid-request-error.js'
import { formatError } from '../lib/util/error.js'
import { type RequestId, requestIdSchema } from './request-id.js'

export const REQUEST_URI_PREFIX = 'urn:ietf:params:oauth:request_uri:'

export const requestUriSchema = z
  .string()
  .refine(
    (data): data is `${typeof REQUEST_URI_PREFIX}${RequestId}` =>
      data.startsWith(REQUEST_URI_PREFIX) &&
      requestIdSchema.safeParse(decodeRequestUri(data as any)).success,
    {
      message: 'Invalid request_uri format',
    },
  )

export type RequestUri = z.infer<typeof requestUriSchema>

export function encodeRequestUri(requestId: RequestId): RequestUri {
  return `${REQUEST_URI_PREFIX}${encodeURIComponent(requestId) as RequestId}`
}

export function decodeRequestUri(requestUri: RequestUri): RequestId {
  const requestIdEnc = requestUri.slice(REQUEST_URI_PREFIX.length)
  return decodeURIComponent(requestIdEnc) as RequestId
}

export function parseRequestUri(
  requestUri: string,
  parseParams?: { path?: (string | number)[] },
): RequestUri {
  const parseResult = requestUriSchema.safeParse(requestUri)
  if (!parseResult.success) {
    const err = parseResult.error
    if (parseParams?.path) {
      for (const issue of err.issues) issue.path.unshift(...parseParams.path)
    }
    const msg = formatError(err, 'Invalid "request_uri" query parameter')
    throw new InvalidRequestError(msg, err)
  }
  return parseResult.data
}
