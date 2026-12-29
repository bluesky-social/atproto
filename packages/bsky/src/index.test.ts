import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServerConfig } from './config.js'
import type { AppContext } from './context.js'
import { BskyAppView } from './index.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('HTTP draining', () => {
  it('reads the timeout from the environment', () => {
    const config = readConfig('90000')

    expect(config.httpDrainTimeoutMs).toBe(90_000)
  })

  it('rejects an invalid timeout', () => {
    expect(() => readConfig('90000ms')).toThrow(
      'invalid BSKY_HTTP_DRAIN_TIMEOUT_MS',
    )
  })

  it('allows an active request to finish after the default timeout', async () => {
    const requestStarted = deferred()
    const finishRequest = deferred()
    const config = readConfig('2000')
    const app = express()
    app.get('/slow', async (_req, res) => {
      requestStarted.resolve()
      await finishRequest.promise
      res.send('complete')
    })
    // The resources destroy() disposes of
    const idResolver = { [Symbol.asyncDispose]: vi.fn(async () => {}) }
    const federatedFetch = { [Symbol.asyncDispose]: vi.fn(async () => {}) }
    const ctx = {
      cfg: config,
      dataplaneHostList: undefined,
      featureGatesClient: {
        start: vi.fn(),
        destroy: vi.fn(),
      },
      typeaheadProhibitedTerms: undefined,
      etcd: undefined,
      idResolver,
      federatedFetch,
    } as unknown as AppContext
    const bsky = new BskyAppView({ ctx, app })
    const server = await bsky.start()
    const { port } = server.address() as AddressInfo
    const responsePromise = fetch(`http://127.0.0.1:${port}/slow`)
    await requestStarted.promise
    const destroyPromise = bsky.destroy()

    try {
      expect(
        await Promise.race([
          destroyPromise.then(() => 'destroyed'),
          wait(1_100, 'draining'),
        ]),
      ).toBe('draining')

      finishRequest.resolve()
      const response = await responsePromise
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('complete')
      await destroyPromise

      expect(idResolver[Symbol.asyncDispose]).toHaveBeenCalledOnce()
      expect(federatedFetch[Symbol.asyncDispose]).toHaveBeenCalledOnce()
    } finally {
      finishRequest.resolve()
      await destroyPromise
    }
  })
})

function readConfig(httpDrainTimeoutMs: string) {
  vi.stubEnv('BSKY_BSYNC_URL', 'http://localhost')
  vi.stubEnv('MOD_SERVICE_DID', 'did:example:labeler')
  vi.stubEnv('BSKY_HTTP_DRAIN_TIMEOUT_MS', httpDrainTimeoutMs)
  return ServerConfig.readEnv({
    dataplaneUrls: ['http://localhost'],
    port: 0,
  })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}
