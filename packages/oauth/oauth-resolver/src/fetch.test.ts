import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Fetch } from '@atproto-labs/fetch'
import {
  METADATA_MAX_SIZE,
  METADATA_TIMEOUT,
  boundedSafeFetch,
} from './fetch.js'

const METADATA_URL =
  'https://pds.example.com/.well-known/oauth-authorization-server'

/** Answers a JSON body of `size` bytes, streamed without a Content-Length */
function answerBytes(size: number): Fetch<unknown> {
  return async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(size).fill(0x20))
          controller.close()
        },
      }),
      { headers: { 'content-type': 'application/json' } },
    )
}

/** Never answers, unless aborted */
const neverAnswer: Fetch<unknown> = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
  })

describe(boundedSafeFetch, () => {
  it('reads a response of the maximum size', async () => {
    const fetch = boundedSafeFetch({
      safeFetch: answerBytes(METADATA_MAX_SIZE),
    })
    const response = await fetch(METADATA_URL)

    await expect(response.arrayBuffer()).resolves.toHaveProperty(
      'byteLength',
      METADATA_MAX_SIZE,
    )
  })

  it('refuses a response larger than the maximum size', async () => {
    const fetch = boundedSafeFetch({
      safeFetch: answerBytes(METADATA_MAX_SIZE + 1),
    })
    const response = await fetch(METADATA_URL)

    await expect(response.arrayBuffer()).rejects.toThrow('Response too large')
  })

  it('refuses a response larger than the maxSize option', async () => {
    const fetch = boundedSafeFetch({ safeFetch: answerBytes(11), maxSize: 10 })
    const response = await fetch(METADATA_URL)

    await expect(response.arrayBuffer()).rejects.toThrow('Response too large')
  })

  it.for([
    { note: 'by default', options: {}, timeout: METADATA_TIMEOUT },
    { note: 'with the timeout option', options: { timeout: 50 }, timeout: 50 },
  ])(
    'gives up on a host that does not answer in time $note',
    async ({ options, timeout }) => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const fetch = boundedSafeFetch({ ...options, safeFetch: neverAnswer })

      let settled = false
      const assertion = expect(
        fetch(METADATA_URL).finally(() => {
          settled = true
        }),
      ).rejects.toSatisfy((err) => {
        expect(err).toMatchObject({ name: 'TimeoutError' })
        return true
      })
      await vi.advanceTimersByTimeAsync(timeout - 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await assertion
    },
  )
})
