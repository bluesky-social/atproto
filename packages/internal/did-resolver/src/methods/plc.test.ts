import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Fetch } from '@atproto-labs/fetch'
import { DidPlcMethod } from './plc.js'

const DID = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'

const document = {
  '@context': ['https://www.w3.org/ns/did/v1'],
  id: DID,
}

/** A fetch whose response never arrives, unless aborted */
const neverAnswer: Fetch<unknown> = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
  })

function useFakeTimers() {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

/** Expects `promise` to reject with a timeout after exactly `ms` */
async function expectTimeoutAfter(promise: Promise<unknown>, ms: number) {
  let settled = false
  const assertion = expect(
    promise.finally(() => {
      settled = true
    }),
  ).rejects.toSatisfy((err) => {
    expect(err).toMatchObject({ name: 'TimeoutError' })
    return true
  })
  await vi.advanceTimersByTimeAsync(ms - 1)
  expect(settled).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await assertion
}

describe(DidPlcMethod, () => {
  it('resolves a document from the PLC directory, with the fetch given', async () => {
    const fetch = vi.fn<Fetch<unknown>>(async () => Response.json(document))
    const method = new DidPlcMethod({
      fetch,
      plcDirectoryUrl: 'https://plc.example.com',
    })

    await expect(method.resolve(DID)).resolves.toMatchObject({ id: DID })
    expect(fetch).toHaveBeenCalledOnce()
    const [input] = fetch.mock.calls[0]!
    expect(String(input)).toBe(
      `https://plc.example.com/${encodeURIComponent(DID)}`,
    )
  })

  it('gives up on a directory that does not answer in 10 seconds', async () => {
    useFakeTimers()
    const method = new DidPlcMethod({ fetch: neverAnswer })

    await expectTimeoutAfter(method.resolve(DID), 10e3)
  })

  it('gives up after the timeout given', async () => {
    useFakeTimers()
    const method = new DidPlcMethod({ fetch: neverAnswer, timeout: 500 })

    await expectTimeoutAfter(method.resolve(DID), 500)
  })

  it('still aborts with the signal of the caller', async () => {
    const method = new DidPlcMethod({ fetch: neverAnswer })
    const controller = new AbortController()
    const reason = new Error('aborted by the caller')

    const result = method.resolve(DID, { signal: controller.signal })
    controller.abort(reason)

    await expect(result).rejects.toBe(reason)
  })
})
