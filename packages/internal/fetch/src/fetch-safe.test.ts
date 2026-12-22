import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { getSafeFetch } from './fetch-safe.js'
import type { Fetch } from './fetch.js'

describe(getSafeFetch, () => {
  const fetch: Fetch = async () => new Response()
  const safeFetch: Fetch = async () => new Response()

  it('throws outside of an end-user device when no safeFetch is given', () => {
    expect(() => getSafeFetch()).toThrow(TypeError)
    expect(() => getSafeFetch({ fetch })).toThrow(TypeError)
    expect(() => getSafeFetch({ fetch, safeFetch: undefined })).toThrow(
      TypeError,
    )
  })

  it('returns the safeFetch given', () => {
    expect(getSafeFetch({ fetch, safeFetch })).toBe(safeFetch)
  })

  it('accepts globalThis.fetch, to opt out of SSRF protection', () => {
    expect(getSafeFetch({ safeFetch: globalThis.fetch })).toBe(globalThis.fetch)
  })

  it('accepts its own result', () => {
    const resolved = getSafeFetch({ safeFetch: globalThis.fetch })
    expect(getSafeFetch({ fetch, safeFetch: resolved })).toBe(resolved)
  })
})

describe('getSafeFetch in React Native', () => {
  async function importInReactNative() {
    // As set by React Native's setUpNavigator.js
    vi.stubGlobal('navigator', { product: 'ReactNative' })
    vi.resetModules()
    onTestFinished(() => {
      vi.unstubAllGlobals()
      vi.resetModules()
    })
    return import('./fetch-safe.js')
  }

  it('defaults to the fetch given', async () => {
    const { getSafeFetch } = await importInReactNative()
    const fetch: Fetch = async () => new Response()
    expect(getSafeFetch({ fetch })).toBe(fetch)
  })

  it('defaults to globalThis.fetch', async () => {
    const { getSafeFetch } = await importInReactNative()
    expect(getSafeFetch()).toBe(globalThis.fetch)
  })
})
