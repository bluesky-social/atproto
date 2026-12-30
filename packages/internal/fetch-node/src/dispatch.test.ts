import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createDispatcherFetch } from './dispatch.js'

type TestServer = AsyncDisposable & { url: string }

async function startServer(listener: RequestListener): Promise<TestServer> {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(createServer(listener))
  stack.defer(() => server.closeAllConnections())
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const resources = stack.move()
  return {
    url: `http://127.0.0.1:${port}/`,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

function causedBy(message: string) {
  return (err: unknown) => {
    let e = err
    while (e instanceof Error && e.message !== message) e = e.cause
    expect(e).toBeInstanceOf(Error)
    return true
  }
}

describe(createDispatcherFetch, () => {
  describe('disposal', () => {
    it('can be disposed of more than once', async () => {
      await using fetch = createDispatcherFetch()

      await fetch[Symbol.asyncDispose]()
      await expect(fetch[Symbol.asyncDispose]()).resolves.toBeUndefined()
    })

    it('can be disposed of concurrently', async () => {
      await using fetch = createDispatcherFetch()

      await expect(
        Promise.all([
          fetch[Symbol.asyncDispose](),
          fetch[Symbol.asyncDispose](),
        ]),
      ).resolves.toEqual([undefined, undefined])
    })

    it('rejects requests issued after disposal', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      await using fetch = createDispatcherFetch()

      await fetch[Symbol.asyncDispose]()

      await expect(fetch(server.url)).rejects.toSatisfy(
        causedBy('The client is destroyed'),
      )
    })

    it('aborts requests in flight', async () => {
      let onRequest!: () => void
      const received = new Promise<void>((resolve) => (onRequest = resolve))
      // Never responds: disposal must not wait for the request to complete.
      await using server = await startServer(() => onRequest())
      await using fetch = createDispatcherFetch()

      const pending = fetch(server.url)
      await received

      await fetch[Symbol.asyncDispose]()

      await expect(pending).rejects.toSatisfy(
        causedBy('The client is destroyed'),
      )
    })
  })
})
