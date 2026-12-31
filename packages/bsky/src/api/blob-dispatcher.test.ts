import diagnosticsChannel, { tracingChannel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { type RequestListener, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { request } from 'undici'
import { describe, expect, it } from 'vitest'
import { UNTRUSTED_DESTINATION_CHANNEL } from '@atproto-labs/fetch-node'
import type { ServerConfig } from '../config.js'
import {
  RATE_LIMIT_BYPASS_HEADER,
  createBlobDispatcher,
} from './blob-dispatcher.js'

const createConfig = (proxyMaxRetries: number) =>
  ({
    disableSsrfProtection: true,
    proxyAllowHTTP2: false,
    proxyBodyTimeout: 30e3,
    proxyHeadersTimeout: 30e3,
    proxyMaxResponseSize: 10 * 1024 * 1024,
    proxyMaxRetries,
  }) as ServerConfig

async function getRequestCount(statusCode: number, proxyMaxRetries: number) {
  let requestCount = 0
  await using server = createServer((_req, res) => {
    requestCount += 1
    res.writeHead(statusCode).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const address = server.address()
  if (address == null || typeof address === 'string') {
    throw new Error('Expected server to listen on a TCP port')
  }

  const dispatcher = createBlobDispatcher(createConfig(proxyMaxRetries))
  try {
    await expect(
      request(`http://127.0.0.1:${address.port}`, { dispatcher }),
    ).rejects.toMatchObject({ statusCode })
  } finally {
    await dispatcher.close()
  }

  return requestCount
}

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

/**
 * Follows a redirect, to the same origin or to another one, and returns the
 * bypass header the final hop received.
 */
async function bypassHeaderAfterRedirect(crossOrigin: boolean) {
  let received: string | string[] | undefined
  const final: RequestListener = (req, res) => {
    received = req.headers[RATE_LIMIT_BYPASS_HEADER]
    res.writeHead(200).end()
  }
  await using target = createServer(final)
  const targetOrigin = await listen(target)
  await using entry = createServer((req, res) => {
    if (req.url === '/final') return final(req, res)
    res
      .writeHead(302, {
        location: crossOrigin ? `${targetOrigin}/final` : '/final',
      })
      .end()
  })
  const entryOrigin = await listen(entry)

  const dispatcher = createBlobDispatcher(createConfig(0))
  try {
    const res = await request(`${entryOrigin}/start`, {
      dispatcher,
      headers: { [RATE_LIMIT_BYPASS_HEADER]: 'secret' },
    })
    // Only the final hop answers 200: the redirect was followed.
    expect(res.statusCode).toBe(200)
    await res.body.dump()
  } finally {
    await dispatcher.close()
  }

  return received
}

describe(createBlobDispatcher, () => {
  it('does not retry 429 responses', async () => {
    expect(await getRequestCount(429, 3)).toBe(1)
  })

  it('retains the configured retry count for other statuses', async () => {
    expect(await getRequestCount(503, 2)).toBe(3)
  })

  it('keeps the rate limit bypass header on same-origin redirects', async () => {
    expect(await bypassHeaderAfterRedirect(false)).toBe('secret')
  })

  it('strips the rate limit bypass header on cross-origin redirects', async () => {
    expect(await bypassHeaderAfterRedirect(true)).toBeUndefined()
  })

  it('reports the requests it sends as sent to an untrusted destination', async () => {
    using requests = recordCreatedRequests()
    const dispatcher = createBlobDispatcher({
      ...createConfig(0),
      disableSsrfProtection: false,
    } as ServerConfig)
    try {
      // The connect-time lookup refuses the loopback address: nothing is
      // dialed, but the request is created.
      await expect(
        request('https://localhost/blob', { dispatcher }),
      ).rejects.toThrow()
    } finally {
      await dispatcher.close()
    }

    expect(requests.created).toEqual([['/blob', true]])
  })

  it('does not report the requests it sends without SSRF protection', async () => {
    using requests = recordCreatedRequests()
    await using server = createServer((_req, res) => res.writeHead(200).end())
    const origin = await listen(server)
    const dispatcher = createBlobDispatcher(createConfig(0))
    try {
      const res = await request(`${origin}/blob`, { dispatcher })
      await res.body.dump()
    } finally {
      await dispatcher.close()
    }

    expect(requests.created).toEqual([['/blob', false]])
  })
})

/**
 * Records the path of every request undici creates, and whether it was created
 * during a dispatch reported as sent to an untrusted destination.
 */
function recordCreatedRequests() {
  const channel = tracingChannel(UNTRUSTED_DESTINATION_CHANNEL)
  let depth = 0
  const subscribers = {
    start: () => {
      depth++
    },
    end: () => {
      depth--
    },
    asyncStart: () => {},
    asyncEnd: () => {},
    error: () => {},
  }
  const created: Array<[path: string, untrusted: boolean]> = []
  const onCreate = (message: unknown) => {
    const { request } = message as { request: { path: string } }
    created.push([request.path, depth > 0])
  }
  channel.subscribe(subscribers)
  diagnosticsChannel.subscribe('undici:request:create', onCreate)
  return {
    created,
    [Symbol.dispose]() {
      diagnosticsChannel.unsubscribe('undici:request:create', onCreate)
      channel.unsubscribe(subscribers)
    },
  }
}
