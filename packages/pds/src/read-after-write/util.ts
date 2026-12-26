import { type Duplex, pipeline } from 'node:stream'
import type express from 'express'
import { createDecoders, streamToNodeBuffer } from '@atproto/common'
import type { LexValue } from '@atproto/lex-data'
import { lexParseJsonBytes, lexStringify } from '@atproto/lex-json'
import { type DidString, l } from '@atproto/lex-schema'
import {
  type HandlerPipeThrough,
  ResponseType,
  XRPCError as XRPCServerError,
} from '@atproto/xrpc-server'
import type { AppContext } from '../context.js'
import { readStickyLogger as log } from '../logger.js'
import {
  MAX_RESPONSE_CODINGS,
  isJsonContentType,
  pipethrough,
} from '../pipethrough.js'
import type { HandlerResponse, LocalRecords, MungeFn } from './types.js'

export const getLocalLag = (local: LocalRecords): number | undefined => {
  let oldest: string | undefined = local.profile?.indexedAt
  for (const post of local.posts) {
    if (!oldest || post.indexedAt < oldest) {
      oldest = post.indexedAt
    }
  }
  if (!oldest) return undefined
  return Date.now() - new Date(oldest).getTime()
}

export const pipethroughReadAfterWrite = async <
  M extends (l.Query | l.Procedure) & {
    output: l.Payload<`application/json`, l.Schema<LexValue>>
  },
>(
  ctx: AppContext,
  reqCtx: { req: express.Request; auth: { credentials: { did: string } } },
  ns: l.Main<M>,
  munge: MungeFn<l.InferMethodOutputBody<M>>,
): Promise<
  HandlerResponse<l.InferMethodOutputBody<M>> | HandlerPipeThrough
> => {
  const { req, auth } = reqCtx
  const requester = auth.credentials.did as DidString
  const method = l.getMain(ns)

  const upstream = await pipethrough(ctx, req, { iss: requester })

  const rev = upstream.headers['atproto-repo-rev']
  if (!rev) return upstream

  if (isJsonContentType(upstream.encoding) === false) {
    // content-type is present but not JSON, we can't munge this
    return upstream
  }

  const {
    'content-encoding': contentEncoding,
    'content-length': contentLength,
    ...headers
  } = upstream.headers

  const { maxResponseSize } = ctx.cfg.proxy
  if (contentLength !== undefined && Number(contentLength) > maxResponseSize) {
    // Too large to buffer: return it as is, un-munged.
    return upstream
  }

  const localRecords = await ctx.actorStore
    .read(requester, (store) => store.record.getRecordsSinceRev(rev))
    .catch((err: unknown) => {
      log.warn({ err, requester }, 'error in read after write munge')
      return null
    })
  if (!localRecords?.count) {
    // No new local records since the upstream revision
    return upstream
  }

  // @NOTE maxResponseSize bounds the bytes undici reads off the wire. Decoding
  // can turn them into a much larger body, so the decoded body is bounded too.
  let decoders: Duplex[]
  try {
    decoders = createDecoders(contentEncoding, {
      maxSize: maxResponseSize,
      maxCodings: MAX_RESPONSE_CODINGS,
      maxSizeError: () => new TypeError('upstream response too large'),
    })
  } catch (err: unknown) {
    return upstream
  }

  // Buffered before anything is sent, so that a failure is answered as such.
  const buffer = await streamToNodeBuffer(
    pipeline([upstream.stream, ...decoders], () => {}) as Duplex,
  ).catch((err: unknown) => {
    throw new XRPCServerError(
      ResponseType.UpstreamFailure,
      err instanceof TypeError
        ? err.message
        : 'unable to decode upstream response',
      undefined,
      { cause: err },
    )
  })

  // @NOTE upstream.stream is now consumed and must not be returned bellow this
  // point.
  try {
    const upstreamLex = lexParseJsonBytes(buffer, { strict: false })
    const upstreamData = method.output.schema.validate(upstreamLex, {
      strict: false,
    }) as any

    const data = await ctx.actorStore
      .read(requester, async (store) => {
        const localViewer = ctx.localViewer(store)
        return munge(localViewer, upstreamData, localRecords, requester)
      })
      .catch((err: unknown) => {
        log.error({ err, requester }, 'error in read after write munge')
        throw err
      })

    const lag = getLocalLag(localRecords)
    return {
      encoding: upstream.encoding,
      buffer: Buffer.from(lexStringify(data)),
      headers:
        lag !== undefined
          ? { ...headers, 'Atproto-Upstream-Lag': lag.toString(10) }
          : headers,
    }
  } catch {
    // Ignore data parsing errors
    return { encoding: upstream.encoding, buffer, headers }
  }
}

export const formatMungedResponse = <T>(
  body: T,
  lag?: number,
): HandlerResponse<T> => ({
  encoding: 'application/json',
  body,
  headers:
    lag !== undefined
      ? { 'Atproto-Upstream-Lag': lag.toString(10) }
      : undefined,
})
