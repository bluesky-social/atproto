import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { createHttpTerminator } from 'http-terminator'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServerConfig } from './config.js'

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
    const server = createServer(async (_req, res) => {
      requestStarted.resolve()
      await finishRequest.promise
      res.end('complete')
    })
    const terminator = createHttpTerminator({
      server,
      gracefulTerminationTimeout: config.httpDrainTimeoutMs,
    })
    await once(server.listen(0), 'listening')
    const { port } = server.address() as AddressInfo
    const responsePromise = fetch(`http://127.0.0.1:${port}/slow`)
    await requestStarted.promise
    const terminatePromise = terminator.terminate()

    try {
      expect(
        await Promise.race([
          terminatePromise.then(() => 'terminated'),
          wait(1_100, 'draining'),
        ]),
      ).toBe('draining')

      finishRequest.resolve()
      const response = await responsePromise
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('complete')
      await terminatePromise
    } finally {
      finishRequest.resolve()
      await terminatePromise
    }
  })
})

function readConfig(httpDrainTimeoutMs: string) {
  vi.stubEnv('BSKY_BSYNC_URL', 'http://localhost')
  vi.stubEnv('MOD_SERVICE_DID', 'did:example:labeler')
  vi.stubEnv('BSKY_HTTP_DRAIN_TIMEOUT_MS', httpDrainTimeoutMs)
  return ServerConfig.readEnv({ dataplaneUrls: ['http://localhost'] })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}
