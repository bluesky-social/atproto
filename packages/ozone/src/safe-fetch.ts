import { Transform, type TransformCallback } from 'node:stream'
import { createSafeFetch as createSsrfSafeFetch } from '@atproto-labs/fetch-node'

const DEFAULT_RESPONSE_MAX_SIZE = 10 * 1024 * 1024

export const createSafeFetch = ({
  timeout = Infinity,
  responseMaxSize = DEFAULT_RESPONSE_MAX_SIZE,
  followRedirects = false,
}: {
  timeout?: number
  responseMaxSize?: number
  /**
   * Follow redirects instead of failing on them. The SSRF checks apply to
   * every redirect hop, and the timeout covers the whole chain.
   */
  followRedirects?: boolean
} = {}): typeof globalThis.fetch & AsyncDisposable => {
  const safeFetch = createSsrfSafeFetch({
    allowCustomPort: true,
    allowImplicitRedirect: true,
    allowIpHost: false,
    responseMaxSize,
    timeout,
  })

  const ozoneSafeFetch: typeof globalThis.fetch & Partial<AsyncDisposable> =
    async function ozoneSafeFetch(input, init = undefined) {
      return safeFetch(input, {
        ...init,
        redirect: followRedirects ? 'follow' : 'error',
      })
    }

  ozoneSafeFetch[Symbol.asyncDispose] = async () => safeFetch.destroy()

  return ozoneSafeFetch as typeof globalThis.fetch & AsyncDisposable
}

export class BodyTimeoutTransform extends Transform {
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly timeout: number) {
    super()
    this.resetTimer()
  }

  override _transform(
    chunk: unknown,
    encoding: BufferEncoding,
    callback: TransformCallback,
  ) {
    this.resetTimer()
    callback(null, chunk)
  }

  override _flush(callback: TransformCallback) {
    this.clearTimer()
    callback()
  }

  override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void,
  ) {
    this.clearTimer()
    callback(error)
  }

  private resetTimer() {
    this.clearTimer()
    this.timer = setTimeout(
      () => this.destroy(new Error('Blob body timeout')),
      this.timeout,
    )
    this.timer.unref()
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }
}
