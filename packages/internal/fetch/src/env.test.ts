import { describe, expect, it } from 'vitest'
import {
  detectBrowser,
  detectReactNative,
  isBrowser,
  isEndUserDevice,
  isExpo,
} from './env.js'

const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0'

function windowScope(extra: Record<string, unknown> = {}) {
  const scope: Record<string, unknown> = {
    document: {},
    navigator: { userAgent },
    ...extra,
  }
  scope.window = scope
  scope.self = scope
  return scope
}

function workerScope(extra: Record<string, unknown> = {}) {
  class WorkerGlobalScope {}
  const scope = Object.assign(Object.create(WorkerGlobalScope.prototype), {
    WorkerGlobalScope,
    navigator: { userAgent },
    ...extra,
  })
  scope.self = scope
  return scope
}

describe(detectBrowser, () => {
  it('is true in a window', () => {
    expect(detectBrowser(windowScope())).toBe(true)
  })

  it('is true in a web worker', () => {
    expect(detectBrowser(workerScope())).toBe(true)
  })

  it('is false in a worker scope that is not the global', () => {
    const scope = workerScope()
    scope.self = {}
    expect(detectBrowser(scope)).toBe(false)
  })

  it.each([
    ['process.versions.node', { process: { versions: { node: '24.0.0' } } }],
    ['Deno', { Deno: {} }],
  ])('is false where %s is defined', (_name, extra) => {
    expect(detectBrowser(windowScope(extra))).toBe(false)
    expect(detectBrowser(workerScope(extra))).toBe(false)
  })

  it('is true in a window and in a worker with a process shim', () => {
    const process = { env: {} }
    expect(detectBrowser(windowScope({ process }))).toBe(true)
    expect(detectBrowser(workerScope({ process }))).toBe(true)
  })

  it('is false in jsdom', () => {
    const navigator = { userAgent: `${userAgent} jsdom/26.1.0` }
    expect(detectBrowser(windowScope({ navigator }))).toBe(false)
  })

  it('is false without a navigator', () => {
    expect(detectBrowser(windowScope({ navigator: undefined }))).toBe(false)
  })

  it('is false in Node.js', () => {
    expect(isBrowser).toBe(false)
  })
})

describe(detectReactNative, () => {
  it('is true in React Native', () => {
    // As set by React Native's setUpNavigator.js
    expect(detectReactNative({ navigator: { product: 'ReactNative' } })).toBe(
      true,
    )
  })

  it('is false in a browser', () => {
    expect(detectReactNative(windowScope())).toBe(false)
    expect(
      detectReactNative({ navigator: { product: 'Gecko', userAgent } }),
    ).toBe(false)
  })

  it('is false without a navigator', () => {
    expect(detectReactNative({})).toBe(false)
  })
})

describe('isEndUserDevice', () => {
  it('is false in Node.js', () => {
    expect(isExpo).toBe(false)
    expect(isEndUserDevice).toBe(false)
  })
})
