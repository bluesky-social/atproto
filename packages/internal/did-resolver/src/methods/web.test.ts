import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Fetch } from '@atproto-labs/fetch'
import {
  DID_WEB_DOCUMENT_MAX_SIZE,
  DID_WEB_DOCUMENT_TIMEOUT,
  DidWebMethod,
} from './web.js'

const DID = 'did:web:example.com'

const document = {
  '@context': ['https://www.w3.org/ns/did/v1'],
  id: DID,
}

/** A response streaming `size` bytes, without a Content-Length */
function streamedResponse(size: number): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(size).fill(0x20))
      controller.close()
    },
  })
  return new Response(body, {
    headers: { 'content-type': 'application/did+ld+json' },
  })
}

/** A fetch whose response never arrives, unless aborted */
const neverAnswer: Fetch<unknown> = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
  })

describe(DidWebMethod, () => {
  it('resolves a document through the safeFetch given', async () => {
    const safeFetch = vi.fn<Fetch<unknown>>(async () => Response.json(document))
    const method = new DidWebMethod({ safeFetch })

    await expect(method.resolve(DID)).resolves.toMatchObject({ id: DID })
    expect(safeFetch).toHaveBeenCalledOnce()
  })

  it('refuses a document larger than the maximum size', async () => {
    const method = new DidWebMethod({
      safeFetch: async () => streamedResponse(DID_WEB_DOCUMENT_MAX_SIZE + 1),
    })

    await expect(method.resolve(DID)).rejects.toThrow('Response too large')
  })

  it('gives up on a host that does not answer in time', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const method = new DidWebMethod({ safeFetch: neverAnswer })

    const result = method.resolve(DID)
    const assertion = expect(result).rejects.toSatisfy((err) => {
      expect(err).toMatchObject({ name: 'TimeoutError' })
      return true
    })
    await vi.advanceTimersByTimeAsync(DID_WEB_DOCUMENT_TIMEOUT)
    await assertion
  })
})
