import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Agent } from 'undici'
import { assert, describe, expect, it, test, vi } from 'vitest'
import { createDispatcherFetch } from './fetch-dispatcher.js'
import { type Dispatcher, buildSafeDispatcher } from './safe-dispatcher.js'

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

describe(createDispatcherFetch, () => {
  it('sends every request, redirect hops included, through the dispatcher', async () => {
    await using server = await startServer((req, res) => {
      if (req.url === '/') res.writeHead(302, { location: '/final' }).end()
      else res.end('final')
    })
    const checked: string[] = []
    await using stack = new AsyncDisposableStack()
    const dispatcher = stack.adopt(
      buildSafeDispatcher({
        ssrfProtection: false,
        checkUrl: (url) => void checked.push(url.origin),
      }),
      (d) => d.destroy(),
    )

    const res = await createDispatcherFetch(dispatcher)(server.url)

    await expect(res.text()).resolves.toBe('final')
    const { origin } = new URL(server.url)
    expect(checked).toEqual([origin, origin])
  })

  it('refuses a request that names a dispatcher of its own', async () => {
    await using server = await startServer((_req, res) => res.end('ok'))
    await using stack = new AsyncDisposableStack()
    const dispatcher = stack.adopt(
      buildSafeDispatcher({ ssrfProtection: false }),
      (d) => d.destroy(),
    )
    const other = stack.adopt(new Agent(), (d) => d.destroy())

    await expect(
      createDispatcherFetch(dispatcher)(server.url, {
        dispatcher: other,
      } as RequestInit),
    ).rejects.toThrow('fetch failed')
  })

  it('refuses the response of a fetch that ignores the dispatcher', async () => {
    await using stack = new AsyncDisposableStack()
    const dispatcher = stack.adopt(
      buildSafeDispatcher({ ssrfProtection: false }),
      (d) => d.destroy(),
    )
    let cancelled = false
    const body = new ReadableStream({
      cancel: () => void (cancelled = true),
    })
    const fetch = vi.fn(async () => new Response(body))

    await expect(
      createDispatcherFetch(dispatcher, fetch)('https://atproto.com/'),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof TypeError)
      expect(err.cause).toMatchObject({
        message:
          'The fetch function did not send the request through its dispatcher',
      })
      return true
    })
    expect(cancelled).toBe(true)
  })

  it('serves a url that fetch() serves without a dispatcher', async () => {
    await using stack = new AsyncDisposableStack()
    const dispatcher = stack.adopt(
      buildSafeDispatcher({ ssrfProtection: false }),
      (d) => d.destroy(),
    )

    const res = await createDispatcherFetch(dispatcher)('data:text/plain,hi')

    await expect(res.text()).resolves.toBe('hi')
  })

  it('leaves the dispatcher to whoever built it', async () => {
    await using server = await startServer((_req, res) => res.end('ok'))
    await using stack = new AsyncDisposableStack()
    const dispatcher = stack.adopt(
      buildSafeDispatcher({ ssrfProtection: false }),
      (d) => d.destroy(),
    )

    const fetch = createDispatcherFetch(dispatcher)

    expect(fetch).not.toHaveProperty('destroy')
    await expect((await fetch(server.url)).text()).resolves.toBe('ok')
  })

  // A dispatcher that is never used: the version is checked first.
  const unused = {} as Dispatcher

  test.each(['6.11.0', '5.28.4', ''])('refuses undici %o', (version) => {
    using _ = vi
      .spyOn(process.versions, 'undici', 'get')
      .mockReturnValue(version)

    expect(() => createDispatcherFetch(unused)).toThrowError(
      'requires undici 6.11.1+',
    )
  })

  it('refuses an undici major it does not know', () => {
    using _ = vi
      .spyOn(process.versions, 'undici', 'get')
      .mockReturnValue('9.0.0')

    expect(() => createDispatcherFetch(unused)).toThrowError('is not supported')
  })

  test.each(['6.11.1', '7.0.0', '8.0.0'])('accepts undici %o', (version) => {
    using _ = vi
      .spyOn(process.versions, 'undici', 'get')
      .mockReturnValue(version)

    expect(createDispatcherFetch(unused)).toBeTypeOf('function')
  })
})
