import { GrowthBookClient } from '@growthbook/growthbook'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeatureGatesClient } from './index.js'

vi.mock('@growthbook/growthbook', () => ({
  GrowthBookClient: vi.fn(),
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(GrowthBookClient).mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe(FeatureGatesClient, () => {
  it('does not start refreshing after destruction during initialization', async () => {
    const initialization = Promise.withResolvers<{
      source: string
      error: null
    }>()
    const growthBookClient = {
      init: vi.fn(() => initialization.promise),
      destroy: vi.fn(),
    }
    vi.mocked(GrowthBookClient).mockImplementation(function () {
      return growthBookClient as unknown as GrowthBookClient
    })
    const client = new FeatureGatesClient({
      growthBookApiHost: 'https://growthbook.example.com',
      growthBookClientKey: 'test-client-key',
    })

    const startPromise = client.start()
    expect(growthBookClient.init).toHaveBeenCalledOnce()

    await client.destroy()
    initialization.resolve({ source: 'test', error: null })
    await startPromise

    expect(growthBookClient.destroy).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
