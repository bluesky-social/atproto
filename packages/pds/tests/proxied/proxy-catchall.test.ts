import { once } from 'node:events'
import type http from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import * as plc from '@did-plc/lib'
import express from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { describe, expect } from 'vitest'
import type { Keypair } from '@atproto/crypto'
import type { LexiconDocument } from '@atproto/lex-document'
import { noAppViewTest } from '../_fixtures.js'

const lexicons = [
  {
    lexicon: 1,
    id: 'com.example.ok',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: { foo: { type: 'string' } } },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'com.example.slow',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: { foo: { type: 'string' } } },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'com.example.abort',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: { foo: { type: 'string' } } },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'com.example.drip',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: { foo: { type: 'string' } } },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'com.example.error',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: { foo: { type: 'string' } } },
        },
      },
    },
  },
] as const satisfies LexiconDocument[]

const serviceId = 'proxy_test'

// The longest a whole request to the proxied service may take.
const PROXY_TIMEOUT = 1000

const it = noAppViewTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    { pds: { proxyTimeout: PROXY_TIMEOUT } },
  )
  .extend(
    'proxyServer',
    { scope: 'file' },
    async ({ network }, { onCleanup }) => {
      const proxyServer = await ProxyServer.create(
        network.pds.ctx.plcClient,
        network.pds.ctx.plcRotationKey,
        serviceId,
      )
      onCleanup(() => proxyServer.close())
      return proxyServer
    },
  )
  .extend('alice', { scope: 'file' }, async ({ network, proxyServer }) => {
    const alice = network.pds.getAgent().withProxy(serviceId, proxyServer.did)

    for (const lex of lexicons) alice.lex.add(lex)

    await alice.createAccount({
      email: 'alice@test.com',
      handle: 'alice.test',
      password: 'alice-pass',
    })
    await network.processAll()
    return alice
  })

describe('proxy header', () => {
  it('rejects when upstream unavailable', async ({ network, alice }) => {
    const serviceId = 'foo_bar'

    const proxyServer = await ProxyServer.create(
      network.pds.ctx.plcClient,
      network.pds.ctx.plcRotationKey,
      serviceId,
    )

    // Make sure the service is not available
    await proxyServer.close()

    const client = alice.withProxy(serviceId, proxyServer.did)
    for (const lex of lexicons) client.lex.add(lex)

    await expect(client.call('com.example.ok')).rejects.toThrow(
      'Upstream service unreachable',
    )
  })

  it('successfully proxies requests', async ({ alice }) => {
    await expect(alice.call('com.example.ok')).resolves.toMatchObject({
      data: { foo: 'ok' },
      success: true,
    })
  })

  it('handles cancelled upstream requests', async ({ alice }) => {
    await expect(alice.call('com.example.abort')).rejects.toThrow('terminated')
  })

  it('ends a response that the upstream drips past the proxy timeout', async ({
    alice,
  }) => {
    // A byte every 100 ms: neither the headers nor the body timeout expires.
    const start = performance.now()
    await expect(alice.call('com.example.drip')).rejects.toThrow('terminated')
    expect(performance.now() - start).toBeLessThan(PROXY_TIMEOUT + 2000)
  })

  it('handles failing upstream requests', async ({ alice }) => {
    await expect(alice.call('com.example.error')).rejects.toThrow(
      expect.objectContaining({
        status: 502,
        error: 'FooBar',
        message: 'My message',
      }),
    )
  })

  it('handles cancelled downstream requests', async ({ alice }) => {
    const ac = new AbortController()

    setTimeout(() => ac.abort(), 20)

    await expect(
      alice.call('com.example.slow', {}, undefined, { signal: ac.signal }),
    ).rejects.toThrow('This operation was aborted')

    await expect(alice.call('com.example.slow')).resolves.toMatchObject({
      data: { foo: 'slow' },
      success: true,
    })
  })
})

class ProxyServer {
  private terminator: HttpTerminator

  constructor(
    server: http.Server,
    public did: string,
  ) {
    this.terminator = createHttpTerminator({ server })
  }

  static async create(
    plcClient: plc.Client,
    keypair: Keypair,
    serviceId: string,
  ): Promise<ProxyServer> {
    const app = express()

    app.get('/xrpc/com.example.ok', (req, res) => {
      res.status(200)
      res.setHeader('content-type', 'application/json')
      res.send('{"foo":"ok"}')
    })

    app.get('/xrpc/com.example.slow', async (req, res) => {
      const wait = async (ms: number) => {
        if (res.destroyed) return
        const ac = new AbortController()
        const abort = () => ac.abort()
        res.on('close', abort)
        try {
          await sleep(ms, undefined, { signal: ac.signal })
        } finally {
          res.off('close', abort)
        }
      }

      await wait(50)

      res.status(200)
      res.setHeader('content-type', 'application/json')
      res.flushHeaders()

      await wait(50)

      for (const char of '{"foo":"slow"}') {
        res.write(char)
        await wait(10)
      }

      res.end()
    })

    app.get('/xrpc/com.example.abort', async (req, res) => {
      res.status(200)
      res.setHeader('content-type', 'application/json')
      res.write('{"foo"')
      await sleep(50)
      res.destroy(new Error('abort'))
    })

    app.get('/xrpc/com.example.drip', (req, res) => {
      res.status(200)
      res.setHeader('content-type', 'application/json')
      res.write('{"foo":"')
      const timer = setInterval(() => res.write('x'), 100)
      res.on('close', () => clearInterval(timer))
    })

    app.get('/xrpc/com.example.error', async (req, res) => {
      res.status(500).json({ error: 'FooBar', message: 'My message' })
    })

    await using stack = new AsyncDisposableStack()
    const server = stack.use(app.listen(0))
    server.keepAliveTimeout = 30 * 1000
    server.headersTimeout = 35 * 1000
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo

    const plcOp = await plc.signOperation(
      {
        type: 'plc_operation',
        rotationKeys: [keypair.did()],
        alsoKnownAs: [],
        verificationMethods: {},
        services: {
          [serviceId]: {
            type: 'TestAtprotoService',
            endpoint: `http://localhost:${port}`,
          },
        },
        prev: null,
      },
      keypair,
    )
    const did = await plc.didForCreateOp(plcOp)
    await plcClient.sendOperation(did, plcOp)
    const proxyServer = new ProxyServer(server, did)
    // The instance closes the server from here on.
    stack.move()
    return proxyServer
  }

  async close() {
    await this.terminator.terminate()
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close()
  }
}
