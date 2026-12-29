import { randomUUID } from 'node:crypto'
import fsSync from 'node:fs'
import fs, { type FileHandle } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream'
import { pipeline as pipelinePromise } from 'node:stream/promises'
import createError, { isHttpError } from 'http-errors'
import {
  VerifyCidError,
  VerifyCidTransform,
  createDecoders,
  fanOut,
  isErrnoException,
} from '@atproto/common'
import { BlobNotFoundError } from '@atproto/repo'
import { type StreamBlobOptions, streamBlob } from '../api/blob-resolver.js'
import type { AppContext } from '../context.js'
import type { Middleware } from '../util/http.js'
import log from './logger.js'
import { createImageProcessor, createImageUpscaler } from './sharp.js'
import { BadPathError, ImageUriBuilder } from './uri.js'
import { type Options, formatsToMimes } from './util.js'

export function createMiddleware(
  ctx: AppContext,
  { prefix = '/' }: { prefix?: string } = {},
): Middleware {
  if (!prefix.startsWith('/') || !prefix.endsWith('/')) {
    throw new TypeError('Prefix must start and end with a slash')
  }

  // If there is a CDN, we don't need to serve images
  if (ctx.cfg.cdnUrl) {
    return (req, res, next) => next()
  }

  const cache = new BlobDiskCache(ctx.cfg.blobCacheLocation)

  // @TODO this should be from configuration
  const imageMaxSize = 100 * 1024 * 1024 // 100 MB

  return async (req, res, next) => {
    if (res.destroyed) return
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (!req.url?.startsWith(prefix)) return next()
    const { 0: path, 1: _search } = req.url.slice(prefix.length - 1).split('?')
    if (!path.startsWith('/') || path === '/') return next()

    try {
      const options = ImageUriBuilder.getOptions(path)
      const outputType = getMime(options.format)

      const cacheKey = [options.did, options.cid, options.preset].join('::')

      // Cached flow

      try {
        const cachedImage = await cache.get(cacheKey)
        res.statusCode = 200
        res.setHeader('x-cache', 'hit')
        res.setHeader('content-type', outputType)
        res.setHeader('cache-control', `public, max-age=31536000`) // 1 year
        res.setHeader('content-length', cachedImage.size)
        await pipelinePromise(cachedImage, res)
        return
      } catch (err) {
        if (!(err instanceof BlobNotFoundError)) {
          log.error({ cacheKey, err }, 'failed to serve cached image')
        }

        if (res.headersSent || res.destroyed) {
          res.destroy()
          return // nothing we can do...
        } else {
          // Ignore and move on to non-cached flow.
          res.removeHeader('x-cache')
          res.removeHeader('content-type')
          res.removeHeader('cache-control')
          res.removeHeader('content-length')
        }
      }

      // Non-cached flow

      const streamOptions: StreamBlobOptions = {
        did: options.did,
        cid: options.cid,
      }

      await streamBlob(ctx, streamOptions, (upstream, { did, cid, url }) => {
        // Definitely not an image ? Let's fail right away.
        if (isImageMime(upstream.headers['content-type']) === false) {
          throw createError(400, 'Not an image')
        }

        const contentLength = upstream.headers['content-length']
          ? Number(upstream.headers['content-length'])
          : undefined
        if (contentLength && contentLength > imageMaxSize) {
          throw createError(400, 'Image too large')
        }

        const streams = [
          // decompress
          ...createDecoders(upstream.headers['content-encoding'], {
            maxSize: imageMaxSize,
            maxSizeError: () => createError(400, 'Image too large'),
          }),
          // verify
          new VerifyCidTransform(cid),
          // upscale
          createImageUpscaler(options),
          // format (jpeg/webp)
          createImageProcessor(options).once('info', (info) => {
            // @NOTE sharp does emit this in time to be set as a header
            if (!res.destroyed && !res.headersSent) {
              res.setHeader('content-length', info.size)
            }
          }),
          // send downstream and save to cache in parallel. Applies backpressure
          // based on slowest consumer, avoiding memory pressure.
          fanOut(res, (branch) => {
            void cache
              .put(cacheKey, branch)
              .finally(() => {
                // Fail-safe: Make sure that the fanOut is no longer waiting for
                // this branch to drain (note that the cache implementation
                // should do this automatically).
                branch.destroy()
              })
              .catch((err: unknown) => {
                log.warn(
                  { err, did, cid: cid.toString(), pds: url.origin },
                  'failed to cache processed image',
                )
              })
          }),
        ]

        res.statusCode = 200
        res.setHeader('content-type', outputType)
        res.setHeader('cache-control', `public, max-age=31536000`) // 1 year
        res.setHeader('x-cache', 'miss')

        pipeline(streams, (err) => {
          if (err) {
            log.warn(
              { err, did, cid: cid.toString(), pds: url.origin },
              'blob resolution failed during transmission',
            )
          }
        })

        return streams[0]!
      })
    } catch (err) {
      if (res.headersSent || res.destroyed) {
        res.destroy()
      } else {
        res.removeHeader('content-type')
        res.removeHeader('content-length')
        res.removeHeader('cache-control')
        res.removeHeader('x-cache')

        if (err instanceof BadPathError) {
          next(createError(400, err))
        } else if (err instanceof VerifyCidError) {
          next(createError(404, 'Blob not found', err))
        } else if (isHttpError(err)) {
          next(err)
        } else {
          next(createError(502, 'Upstream Error', { cause: err }))
        }
      }
    }
  }
}

function isImageMime(
  contentType: string | string[] | undefined,
): undefined | boolean {
  if (contentType == null || contentType === 'application/octet-stream') {
    return undefined // maybe
  }
  if (Array.isArray(contentType)) {
    if (contentType.length === 0) return undefined // should never happen
    if (contentType.length === 1) return isImageMime(contentType[0])
    return contentType.every(isImageMime) // Should we throw a 502 here?
  }
  return contentType.startsWith('image/')
}

function getMime(format: Options['format']) {
  const mime = formatsToMimes.get(format)
  if (!mime) throw new Error('Unknown format')
  return mime
}

export interface BlobCache {
  get(fileId: string): Promise<Readable & { size: number }>
  put(fileId: string, stream: Readable): Promise<void>
  clear(fileId: string): Promise<void>
  clearAll(): Promise<void>
}

export class BlobDiskCache implements BlobCache {
  tempDir: string
  constructor(basePath?: string) {
    this.tempDir = basePath || path.join(os.tmpdir(), 'bsky--processed-images')
    if (!path.isAbsolute(this.tempDir)) {
      throw new Error('Must provide an absolute path')
    }
    try {
      fsSync.mkdirSync(this.tempDir, { recursive: true })
    } catch (err) {
      // All good if cache dir already exists
      if (isErrnoException(err) && err.code === 'EEXIST') return
    }
  }

  async get(fileId: string) {
    let handle: FileHandle
    try {
      handle = await fs.open(path.join(this.tempDir, fileId), 'r')
    } catch (err) {
      if (isErrnoException(err) && err.code === 'ENOENT') {
        throw new BlobNotFoundError()
      }
      throw err
    }
    try {
      const { size } = await handle.stat()
      // An empty entry can be left over by versions that wrote in place.
      if (size === 0) throw new BlobNotFoundError()
      return Object.assign(handle.createReadStream(), { size })
    } catch (err) {
      await handle.close()
      throw err
    }
  }

  async put(fileId: string, stream: Readable) {
    const filename = path.join(this.tempDir, fileId)
    // Written aside and renamed into place once complete, so that readers never
    // see a partial entry: the response this is cached from ends before the
    // write does, and the write may fail midway.
    const tmpFilename = `${filename}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(tmpFilename, stream, { flag: 'wx' })
      await fs.rename(tmpFilename, filename)
    } catch (err) {
      await fs.rm(tmpFilename, { force: true })
      throw err
    } finally {
      stream.destroy()
    }
  }

  async clear(fileId: string) {
    const filename = path.join(this.tempDir, fileId)
    await fs.rm(filename, { force: true })
  }

  async clearAll() {
    await fs.rm(this.tempDir, { recursive: true, force: true })
  }
}
