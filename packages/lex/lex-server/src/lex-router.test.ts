import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { scheduler } from 'node:timers/promises'
import { assert, describe, expect, it, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import { decodeAll } from '@atproto/lex-cbor'
import { buildAgent, xrpc } from '@atproto/lex-client'
import { parseCid } from '@atproto/lex-data'
import { l } from '@atproto/lex-schema'
import { LexError, LexServerAuthError, LexServerError } from './errors.js'
import {
  type ConnectionInfo,
  type HandlerErrorHook,
  type HealthCheckErrorHook,
  type HealthCheckHandler,
  LexRouter,
  type LexRouterAuth,
  type LexRouterMethodHandler,
  type SocketErrorHook,
} from './lex-router.js'
import { serve, upgradeWebSocket } from './nodejs.js'

// ============================================================================
// Schema Definitions
// ============================================================================

const io = {
  example: {
    echo: l.procedure(
      'io.example.echo',
      l.params(),
      l.payload('*/*'),
      l.payload('*/*'),
    ),
    status: l.query(
      'io.example.status',
      l.params(),
      l.payload('application/json', l.object({ status: l.string() })),
    ),
    ipld: l.procedure(
      'io.example.ipld',
      l.params(),
      l.payload(
        'application/json',
        l.object({
          cid: l.cid(),
          bytes: l.bytes(),
        }),
      ),
      l.payload(
        'application/json',
        l.object({
          cid: l.cid(),
          bytes: l.bytes(),
        }),
      ),
    ),
    paramsToBody: l.query(
      'io.example.paramsToBody',
      l.params({
        name: l.string(),
        pronouns: l.array(l.string()),
      }),
      l.payload(
        'application/json',
        l.object({
          params: l.object({
            name: l.string(),
            pronouns: l.array(l.string()),
          }),
        }),
      ),
    ),
  },
}

const handlers: {
  [K in keyof typeof io.example]: LexRouterMethodHandler<(typeof io.example)[K]>
} = {
  echo: async ({ input }) => ({
    encoding: input.encoding,
    body: input.body.body!,
  }),
  status: async () => ({ body: { status: 'ok' } }),
  ipld: async ({ input }) => ({ body: input.body! }),
  paramsToBody: async ({ params }) => ({ body: { params } }),
}

// ============================================================================
// Basic LexRouter Tests
// ============================================================================

describe(LexRouter, () => {
  it('returns MethodNotImplemented when the route is not found', async () => {
    const router = new LexRouter()
    const request = new Request(`https://example.com/xrpc/foo.bar.baz`)
    const response = await router.fetch(request)
    expect(response.status).toBe(501)
    expect(await response.json()).toMatchObject({
      error: 'MethodNotImplemented',
    })
  })

  it('streams payloads', async () => {
    const router = new LexRouter().add(io.example.echo, handlers.echo)
    const request = new Request('https://example.com/xrpc/io.example.echo', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      // @ts-expect-error
      duplex: 'half',
      body: new ReadableStream({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode('aaa'))
            setTimeout(() => {
              controller.enqueue(new TextEncoder().encode('bbb'))
              setTimeout(() => {
                controller.error(new Error('Stream closed'))
              }, 50)
            }, 50)
          }, 50)
        },
      }),
    })
    const response = await router.fetch(request)

    const reader = response.body!.getReader()
    const chunks: string[] = []
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(new TextDecoder().decode(value))
      }
    } catch (err) {
      expect((err as Error).message).toBe('Stream closed')
    }
    expect(chunks).toEqual(['aaa', 'bbb'])
  })

  it('maps params to body', async () => {
    const router = new LexRouter().add(
      io.example.paramsToBody,
      handlers.paramsToBody,
    )

    const request = new Request(
      'https://example.com/xrpc/io.example.paramsToBody?name=Alice&pronouns=she%2Fher&pronouns=they%2Fthem',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      params: {
        name: 'Alice',
        pronouns: ['she/her', 'they/them'],
      },
    })
  })
})

describe('lex-client integration', () => {
  const router = new LexRouter()
    .add(io.example.echo, handlers.echo)
    .add(io.example.status, handlers.status)

  it('echoes text', async () => {
    const agent = buildAgent({
      fetch: async (input, init) => {
        const request = new Request(input, init)
        return router.fetch(request)
      },
      service: 'https://example.com',
    })
    const message = 'Hello, LexRouter!'
    const response = await xrpc(agent, io.example.echo, {
      body: message,
      encoding: 'text/plain',
    })
    const responseText = new TextDecoder().decode(response.body)
    expect(responseText).toBe(message)
    expect(response.encoding).toBe('text/plain')
  })

  it('streams text', async () => {
    const agent = buildAgent({
      fetch: async (input, init) => {
        const request = new Request(input, init)
        return router.fetch(request)
      },
      service: 'https://example.com',
    })
    const message = 'Hello, LexRouter Stream!'
    const response = await xrpc(agent, io.example.echo, {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(message))
          controller.close()
        },
      }),
      encoding: 'text/plain',
    })
    const responseText = new TextDecoder().decode(response.body)
    expect(responseText).toBe(message)
    expect(response.encoding).toBe('text/plain')
  })

  it('performs simple query', async () => {
    const agent = buildAgent({
      fetch: async (input, init) => {
        const request = new Request(input, init)
        return router.fetch(request)
      },
      service: 'https://example.com',
    })
    const response = await xrpc(agent, io.example.status)
    expect(response.success).toBe(true)
    expect(response.status).toBe(200)
    expect(response.encoding).toBe('application/json')
    expect(response.body.status).toBe('ok')
  })
})

describe('IPLD values', () => {
  it('can send and receive ipld vals', async () => {
    const ipldHandler: LexRouterMethodHandler<typeof io.example.ipld> = vi.fn(
      async ({ input }) => {
        return { body: input.body! }
      },
    )

    const router = new LexRouter().add(io.example.ipld, ipldHandler)

    const agent = buildAgent({
      fetch: async (input, init) => {
        const request = new Request(input, init)
        return router.fetch(request)
      },
      service: 'https://example.com',
    })

    const cid = parseCid(
      'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
    )

    const bytes = new Uint8Array([0, 1, 2, 3])

    const response = await xrpc(agent, io.example.ipld, {
      body: { cid, bytes },
    })

    expect(ipldHandler).toHaveBeenCalledTimes(1)
    expect(response.success).toBe(true)
    expect(response.encoding).toBe('application/json')
    expect(response.body.cid.equals(cid)).toBe(true)
    expect(response.body.bytes).toEqual(bytes)
  })
})

// ============================================================================
// Authentication Tests (ported from xrpc-server/tests/auth.test.ts)
// ============================================================================

describe('Authentication', () => {
  // Basic auth schema
  const io = {
    example: {
      authTest: l.procedure(
        'io.example.authTest',
        l.params(),
        l.payload(
          'application/json',
          l.object({
            present: l.literal(true),
          }),
        ),
        l.payload(
          'application/json',
          l.object({
            username: l.string(),
            original: l.string(),
          }),
        ),
      ),
    },
  }

  type BasicAuthCredentials = {
    username: string
    original: string
  }

  function createBasicAuth(allowed: {
    username: string
    password: string
  }): LexRouterAuth<BasicAuthCredentials> {
    return async ({ request }) => {
      const header = request.headers.get('authorization') ?? ''
      if (!header.startsWith('Basic ')) {
        throw new LexServerAuthError(
          'AuthenticationRequired',
          'Authentication required',
        )
      }
      const original = header.slice(6)
      const decoded = Buffer.from(original, 'base64').toString()
      // @NOTE not using .split(':') to allow colons in password
      const colonIndex = decoded.indexOf(':')
      const [username, password] =
        colonIndex === -1
          ? [decoded, '']
          : [decoded.slice(0, colonIndex), decoded.slice(colonIndex + 1)]
      if (username !== allowed.username || password !== allowed.password) {
        throw new LexServerAuthError(
          'AuthenticationRequired',
          'Invalid credentials',
        )
      }
      return { username, original }
    }
  }

  function basicAuth(creds: { username: string; password: string }) {
    return `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}`
  }

  const authTestHandler: LexRouterMethodHandler<
    typeof io.example.authTest,
    BasicAuthCredentials
  > = async ({ credentials }) => ({
    body: {
      username: credentials.username,
      original: credentials.original,
    },
  })

  it('fails on bad auth before invalid request payload', async () => {
    const router = new LexRouter().add(io.example.authTest, {
      auth: createBasicAuth({ username: 'admin', password: 'password' }),
      handler: authTestHandler,
    })

    const request = new Request(
      'https://example.com/xrpc/io.example.authTest',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: basicAuth({ username: 'admin', password: 'wrong' }),
        },
        body: JSON.stringify({ present: false }),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(401)
    const data = await response.json()
    expect(data.error).toBe('AuthenticationRequired')
  })

  it('fails on invalid request payload after good auth', async () => {
    const router = new LexRouter().add(io.example.authTest, {
      auth: createBasicAuth({ username: 'admin', password: 'password' }),
      handler: authTestHandler,
    })

    const request = new Request(
      'https://example.com/xrpc/io.example.authTest',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: basicAuth({ username: 'admin', password: 'password' }),
        },
        body: JSON.stringify({ present: false }),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.error).toBe('InvalidRequest')
  })

  it('succeeds on good auth and payload', async () => {
    const router = new LexRouter().add(io.example.authTest, {
      auth: createBasicAuth({ username: 'admin', password: 'password' }),
      handler: authTestHandler,
    })

    const request = new Request(
      'https://example.com/xrpc/io.example.authTest',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: basicAuth({ username: 'admin', password: 'password' }),
        },
        body: JSON.stringify({ present: true }),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.username).toBe('admin')
    expect(data.original).toBe('YWRtaW46cGFzc3dvcmQ=')
  })

  it('handles missing auth header', async () => {
    const router = new LexRouter().add(io.example.authTest, {
      auth: createBasicAuth({ username: 'admin', password: 'password' }),
      handler: authTestHandler,
    })

    const request = new Request(
      'https://example.com/xrpc/io.example.authTest',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ present: true }),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(401)
    const data = await response.json()
    expect(data.error).toBe('AuthenticationRequired')
  })
})

// ============================================================================
// Error Handling Tests (ported from xrpc-server/tests/errors.test.ts)
// ============================================================================

describe('Error Handling', () => {
  const io = {
    example: {
      error: l.query(
        'io.example.error',
        l.params({
          which: l.optional(l.string()),
        }),
        l.payload(),
      ),
      throwFalsyValue: l.query(
        'io.example.throwFalsyValue',
        l.params(),
        l.payload(),
      ),
      invalidResponse: l.query(
        'io.example.invalidResponse',
        l.params(),
        l.payload(
          'application/json',
          l.object({
            expectedValue: l.string(),
          }),
        ),
      ),
    },
  }

  describe('Custom Errors', () => {
    it('throws custom error using LexError', async () => {
      const handler: LexRouterMethodHandler<typeof io.example.error> = async ({
        params,
      }) => {
        if (params.which === 'foo') {
          throw new LexServerError(400, {
            error: 'Foo',
            message: 'It was this one!',
          })
        }
        return {}
      }

      const router = new LexRouter().add(io.example.error, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.error?which=foo',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('Foo')
      expect(data.message).toBe('It was this one!')
    })

    it('returns custom error via Response object', async () => {
      const handler: LexRouterMethodHandler<typeof io.example.error> = async ({
        params,
      }) => {
        if (params.which === 'bar') {
          return Response.json(
            { error: 'Bar', message: 'It was that one!' },
            { status: 400 },
          )
        }
        return {}
      }

      const router = new LexRouter().add(io.example.error, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.error?which=bar',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('Bar')
      expect(data.message).toBe('It was that one!')
    })

    it('handles falsy values thrown as InternalServerError', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.throwFalsyValue
      > = async () => {
        throw ''
      }

      const router = new LexRouter().add(io.example.throwFalsyValue, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.throwFalsyValue',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(500)
      const data = await response.json()
      expect(data.error).toBe('InternalServerError')
    })
  })

  describe('HTTP Method Mismatches', () => {
    it('rejects POST for query endpoints', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.error
      > = async () => ({})

      const router = new LexRouter().add(io.example.error, handler)

      const request = new Request('https://example.com/xrpc/io.example.error', {
        method: 'POST',
      })
      const response = await router.fetch(request)

      expect(response.status).toBe(405)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toBe('Method not allowed')
    })

    it('rejects GET for procedure endpoints', async () => {
      const procedure = l.procedure(
        'io.example.procedure',
        l.params(),
        l.payload('application/json', l.object({ data: l.string() })),
        l.payload(),
      )

      const handler: LexRouterMethodHandler<typeof procedure> = async () => ({})

      const router = new LexRouter().add(procedure, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.procedure',
        { method: 'GET' },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(405)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toBe('Method not allowed')
    })
  })

  describe('Method Not Found', () => {
    it('returns MethodNotImplemented for non-existent methods', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.doesNotExist',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(501)
      expect(await response.json()).toMatchObject({
        error: 'MethodNotImplemented',
      })
    })
  })

  describe('Custom Error Handlers', () => {
    it('allows custom onHandlerError handler', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const customRouter = new LexRouter({
        onHandlerError,
      })

      const handler: LexRouterMethodHandler<
        typeof io.example.error
      > = async () => {
        throw new Error('Test error')
      }

      customRouter.add(io.example.error, handler)

      const request = new Request('https://example.com/xrpc/io.example.error')
      const response = await customRouter.fetch(request)

      expect(onHandlerError).toHaveBeenCalled()
      expect(response.status).toBe(500)
    })
  })
})

// ============================================================================
// Routing Tests
// ============================================================================

describe('Routing', () => {
  describe('non-/xrpc/ paths', () => {
    it('returns 404 for non-xrpc paths without fallback', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/health')
      const response = await router.fetch(request)

      expect(response.status).toBe(404)
      expect(await response.text()).toBe('Not Found')
    })

    it('delegates to fallback handler for non-xrpc paths', async () => {
      const fallback = vi.fn(async () => new Response('OK from fallback'))
      const router = new LexRouter({ fallback })

      const request = new Request('https://example.com/health')
      const connection: ConnectionInfo = {
        completed: Promise.resolve(),
        remoteAddr: { hostname: '127.0.0.1', port: 3000, transport: 'tcp' },
      }
      const response = await router.fetch(request, connection)

      expect(fallback).toHaveBeenCalledWith(request, connection)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('OK from fallback')
    })
  })

  describe('/xrpc/_health endpoint', () => {
    it('returns default health check response', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/xrpc/_health')
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok' })
    })

    it('calls custom healthCheck handler', async () => {
      const healthCheck = vi.fn<HealthCheckHandler>(async () => ({
        status: 'ok',
        version: '1.0.0',
      }))
      const router = new LexRouter({ healthCheck })

      const request = new Request('https://example.com/xrpc/_health')
      const response = await router.fetch(request)

      expect(healthCheck).toHaveBeenCalledWith(request, undefined)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok', version: '1.0.0' })
    })

    it.each(['GET', 'HEAD'])(
      'responds to %s requests with a cache-control header',
      async (method) => {
        const router = new LexRouter()
        const request = new Request('https://example.com/xrpc/_health', {
          method,
        })
        const response = await router.fetch(request)

        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toBe('max-age=5')
      },
    )

    it('returns 405 for non-GET requests', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/xrpc/_health', {
        method: 'POST',
      })
      const response = await router.fetch(request)

      expect(response.status).toBe(405)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toBe('Method not allowed')
    })

    it('returns 400 when atproto-proxy header is set', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/xrpc/_health', {
        headers: { 'atproto-proxy': 'did:plc:example#atproto_labeler' },
      })
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toContain('atproto-proxy')
    })

    it('does not call healthCheck when atproto-proxy is set', async () => {
      const healthCheck = vi.fn<HealthCheckHandler>(async () => ({
        status: 'ok',
      }))
      const router = new LexRouter({ healthCheck })
      const request = new Request('https://example.com/xrpc/_health', {
        headers: { 'atproto-proxy': 'did:plc:example#atproto_labeler' },
      })
      const response = await router.fetch(request)

      expect(healthCheck).not.toHaveBeenCalled()
      expect(response.status).toBe(400)
    })

    it('returns 500 InternalServerError when healthCheck throws', async () => {
      const router = new LexRouter({
        healthCheck: () => {
          throw new Error('database unreachable')
        },
      })
      const request = new Request('https://example.com/xrpc/_health')
      const response = await router.fetch(request)

      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({
        error: 'InternalServerError',
        message: 'An internal error occurred',
      })
    })

    it('returns the LexServerError thrown by healthCheck', async () => {
      const router = new LexRouter({
        healthCheck: () => {
          throw new LexServerError(503, {
            error: 'ServiceUnavailable',
            message: 'Draining',
          })
        },
      })
      const request = new Request('https://example.com/xrpc/_health')
      const response = await router.fetch(request)

      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({
        error: 'ServiceUnavailable',
        message: 'Draining',
      })
    })

    it('onHealthCheckError receives LexServerError', async () => {
      const cause = new Error('database unreachable')
      const onHealthCheckError = vi.fn<HealthCheckErrorHook>()
      const router = new LexRouter({
        healthCheck: () => {
          throw cause
        },
        onHealthCheckError,
      })

      const request = new Request('https://example.com/xrpc/_health')
      const connection: ConnectionInfo = {
        completed: Promise.resolve(),
        remoteAddr: { hostname: '127.0.0.1', port: 3000, transport: 'tcp' },
      }
      const response = await router.fetch(request, connection)

      expect(response.status).toBe(500)
      expect(onHealthCheckError).toHaveBeenCalledTimes(1)
      const ctx = onHealthCheckError.mock.calls[0][0]
      expect(ctx.error).toBeInstanceOf(LexServerError)
      expect(ctx.error.status).toBe(500)
      expect(ctx.error.cause).toBe(cause)
      expect(ctx.request).toBe(request)
      expect(ctx.connection).toBe(connection)
    })

    it.each([400, 404, 429])(
      'does not call onHealthCheckError for a thrown %i LexServerError',
      async (status) => {
        const onHealthCheckError = vi.fn<HealthCheckErrorHook>()
        const router = new LexRouter({
          healthCheck: () => {
            throw new LexServerError(status, { error: 'TestError' })
          },
          onHealthCheckError,
        })

        const request = new Request('https://example.com/xrpc/_health')
        const response = await router.fetch(request)

        expect(response.status).toBe(status)
        expect(onHealthCheckError).not.toHaveBeenCalled()
      },
    )

    it.each([500, 503])(
      'calls onHealthCheckError for a thrown %i LexServerError',
      async (status) => {
        const onHealthCheckError = vi.fn<HealthCheckErrorHook>()
        const error = new LexServerError(status, { error: 'TestError' })
        const router = new LexRouter({
          healthCheck: () => {
            throw error
          },
          onHealthCheckError,
        })

        const request = new Request('https://example.com/xrpc/_health')
        const response = await router.fetch(request)

        expect(response.status).toBe(status)
        expect(onHealthCheckError).toHaveBeenCalledTimes(1)
        expect(onHealthCheckError.mock.calls[0][0].error).toBe(error)
      },
    )

    it('does not call onHealthCheckError when the request is aborted', async () => {
      const onHealthCheckError = vi.fn<HealthCheckErrorHook>()
      const controller = new AbortController()
      const request = new Request('https://example.com/xrpc/_health', {
        signal: controller.signal,
      })
      const router = new LexRouter({
        healthCheck: (req) => {
          controller.abort()
          throw req.signal.reason
        },
        onHealthCheckError,
      })

      const response = await router.fetch(request)

      expect(response.status).toBe(499)
      expect(onHealthCheckError).not.toHaveBeenCalled()
    })
  })

  describe('invalid NSID', () => {
    it('returns 400 for invalid NSID format', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/xrpc/not-an-nsid!!')
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toContain('Invalid NSID')
    })

    it('returns 400 for empty NSID', async () => {
      const router = new LexRouter()
      const request = new Request('https://example.com/xrpc/')
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
    })
  })

  describe('atproto-proxy header', () => {
    it('bypasses local handler when atproto-proxy header is set', async () => {
      const router = new LexRouter().add(io.example.status, handlers.status)

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example#atproto_labeler' } },
      )
      const response = await router.fetch(request)

      // The handler should NOT be called - currently returns MethodNotImplemented
      // because proxy is not yet implemented
      expect(response.status).toBe(501)
    })

    it('returns 400 for invalid atproto-proxy header format', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'not-a-valid-proxy' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
      expect(data.message).toContain('atproto-proxy')
    })

    it('returns 400 for atproto-proxy without fragment', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
    })

    it('returns 400 for atproto-proxy with empty fragment', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example#' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
    })

    it('returns 400 for atproto-proxy with spaces', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example #service' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
    })

    it('returns 400 for atproto-proxy with multiple fragments', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example#svc#extra' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
    })

    it('returns 400 for atproto-proxy with space in fragment', async () => {
      const router = new LexRouter()

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { headers: { 'atproto-proxy': 'did:plc:example#service id' } },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
    })
  })

  describe('NSID normalization', () => {
    it('matches handler when URL has uppercase domain segments', async () => {
      const router = new LexRouter().add(io.example.status, handlers.status)

      const request = new Request('https://example.com/xrpc/IO.Example.status')
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok' })
    })

    it('matches handler when URL has mixed-case domain segments', async () => {
      const router = new LexRouter().add(io.example.status, handlers.status)

      const request = new Request('https://example.com/xrpc/IO.EXAMPLE.status')
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok' })
    })

    it('preserves case sensitivity of method name (last segment)', async () => {
      const router = new LexRouter().add(io.example.status, handlers.status)

      // "Status" (uppercase S) should not match "status"
      const request = new Request('https://example.com/xrpc/io.example.Status')
      const response = await router.fetch(request)

      expect(response.status).toBe(501)
      expect(await response.json()).toMatchObject({
        error: 'MethodNotImplemented',
      })
    })

    it('prevents duplicate registration with different domain casing', async () => {
      const router = new LexRouter().add(io.example.status, handlers.status)

      expect(() => {
        // Same NSID with different domain casing should be detected as duplicate
        const statusUpperCase = l.query(
          'IO.Example.status' as 'io.example.status',
          l.params(),
          l.payload('application/json', l.object({ status: l.string() })),
        )
        router.add(statusUpperCase, handlers.status)
      }).toThrow(/already registered/)
    })
  })

  describe('error handling', () => {
    it('onHandlerError receives LexServerError', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const router = new LexRouter({ onHandlerError })

      router.add(io.example.status, async () => {
        throw new Error('Unexpected error')
      })

      const request = new Request('https://example.com/xrpc/io.example.status')
      await router.fetch(request)

      expect(onHandlerError).toHaveBeenCalledTimes(1)
      const ctx = onHandlerError.mock.calls[0][0]
      expect(ctx.error).toBeInstanceOf(LexServerError)
      expect(ctx.error.status).toBe(500)
      expect(ctx.method).toBeDefined()
      expect(ctx.request).toBe(request)
    })

    it.each([400, 401, 404, 429, 499])(
      'does not call onHandlerError for a thrown %i LexServerError',
      async (status) => {
        const onHandlerError = vi.fn<HandlerErrorHook>()
        const router = new LexRouter({ onHandlerError })

        router.add(io.example.status, async () => {
          throw new LexServerError(status, { error: 'TestError' })
        })

        const request = new Request(
          'https://example.com/xrpc/io.example.status',
        )
        const response = await router.fetch(request)

        expect(response.status).toBe(status)
        expect(onHandlerError).not.toHaveBeenCalled()
      },
    )

    it.each([500, 502, 503])(
      'calls onHandlerError for a thrown %i LexServerError',
      async (status) => {
        const onHandlerError = vi.fn<HandlerErrorHook>()
        const router = new LexRouter({ onHandlerError })

        const error = new LexServerError(status, { error: 'TestError' })
        router.add(io.example.status, async () => {
          throw error
        })

        const request = new Request(
          'https://example.com/xrpc/io.example.status',
        )
        const response = await router.fetch(request)

        expect(response.status).toBe(status)
        expect(onHandlerError).toHaveBeenCalledTimes(1)
        expect(onHandlerError.mock.calls[0][0].error).toBe(error)
      },
    )

    it('does not call onHandlerError for auth errors', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const router = new LexRouter({ onHandlerError })

      router.add(io.example.status, {
        auth: () => {
          throw new LexServerAuthError('AuthenticationRequired', 'nope')
        },
        handler: handlers.status,
      })

      const request = new Request('https://example.com/xrpc/io.example.status')
      const response = await router.fetch(request)

      expect(response.status).toBe(401)
      expect(onHandlerError).not.toHaveBeenCalled()
    })

    it('does not call onHandlerError for invalid params', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const router = new LexRouter({ onHandlerError })

      router.add(io.example.paramsToBody, handlers.paramsToBody)

      const request = new Request(
        'https://example.com/xrpc/io.example.paramsToBody',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      expect(onHandlerError).not.toHaveBeenCalled()
    })

    it('does not call onHandlerError for aborted requests', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const router = new LexRouter({ onHandlerError })

      router.add(io.example.status, async (_ctx) => {
        const reason = new Error('aborted')
        throw new Error('handler error', { cause: reason })
      })

      const controller = new AbortController()
      const reason = new Error('aborted')
      controller.abort(reason)

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { signal: controller.signal },
      )

      // Need to create a handler that actually throws with the abort reason
      const router2 = new LexRouter({ onHandlerError })
      router2.add(io.example.status, async ({ signal }) => {
        throw new Error('handler error', { cause: signal.reason })
      })

      const response = await router2.fetch(request)

      expect(response.status).toBe(499)
      expect(onHandlerError).not.toHaveBeenCalled()
    })

    it('returns 499 for aborted requests', async () => {
      const controller = new AbortController()
      const reason = new Error('Client disconnected')
      controller.abort(reason)

      const router = new LexRouter()
      router.add(io.example.status, async () => {
        throw new Error('after abort', { cause: reason })
      })

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { signal: controller.signal },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(499)
      const data = await response.json()
      expect(data.error).toBe('RequestAborted')
    })

    it.each(['Client disconnected', { code: 'ECONNRESET' }])(
      'returns 499 for a non-Error abort reason (%j)',
      async (reason) => {
        const onHandlerError = vi.fn<HandlerErrorHook>()
        const controller = new AbortController()
        controller.abort(reason)

        const router = new LexRouter({ onHandlerError })
        router.add(io.example.status, async ({ signal }) => {
          throw signal.reason
        })

        const request = new Request(
          'https://example.com/xrpc/io.example.status',
          { signal: controller.signal },
        )
        const response = await router.fetch(request)

        expect(response.status).toBe(499)
        expect(onHandlerError).not.toHaveBeenCalled()
      },
    )

    it('returns 499 when the abort reason is deeper in the cause chain', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const controller = new AbortController()
      const reason = new Error('Client disconnected')
      controller.abort(reason)

      const router = new LexRouter({ onHandlerError })
      router.add(io.example.status, async () => {
        throw new Error('outer', {
          cause: new Error('inner', { cause: reason }),
        })
      })

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { signal: controller.signal },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(499)
      expect(onHandlerError).not.toHaveBeenCalled()
    })

    it('does not treat a null abort reason as an abort', async () => {
      const onHandlerError = vi.fn<HandlerErrorHook>()
      const controller = new AbortController()
      controller.abort(null)

      const router = new LexRouter({ onHandlerError })
      router.add(io.example.status, async ({ signal }) => {
        throw signal.reason
      })

      const request = new Request(
        'https://example.com/xrpc/io.example.status',
        { signal: controller.signal },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(500)
      expect(onHandlerError).toHaveBeenCalledTimes(1)
    })
  })
})

// ============================================================================
// Parameter Tests (ported from xrpc-server/tests/parameters.test.ts)
// ============================================================================

describe('Parameters', () => {
  const io = {
    example: {
      paramTest: l.query(
        'io.example.paramTest',
        l.params({
          str: l.string({ minLength: 2, maxLength: 10 }),
          int: l.integer({ minimum: 2, maximum: 10 }),
          bool: l.boolean(),
          arr: l.array(l.integer(), { maxLength: 2 }),
          def: l.optional(l.withDefault(l.integer(), 0)),
        }),
        l.payload(
          'application/json',
          l.object({
            str: l.string(),
            int: l.integer(),
            bool: l.boolean(),
            arr: l.array(l.integer()),
            def: l.optional(l.integer()),
          }),
        ),
      ),
    },
  }

  const handler: LexRouterMethodHandler<typeof io.example.paramTest> = async ({
    params,
  }) => ({
    body: {
      str: params.str,
      int: params.int,
      bool: params.bool,
      arr: params.arr,
      def: params.def,
    },
  })

  const router = new LexRouter().add(io.example.paramTest, handler)

  it('validates query params - valid input', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=5&bool=true&arr=1&arr=2&def=5',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.str).toBe('valid')
    expect(data.int).toBe(5)
    expect(data.bool).toBe(true)
    expect(data.arr).toEqual([1, 2])
    expect(data.def).toBe(5)
  })

  it('applies default values', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=5&bool=true&arr=3&arr=4',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    // def should be undefined or 0 (default) when not provided
    expect(data.def).toBe(0)
  })

  it('coerces types from query strings', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=10&int=5&bool=true&arr=3&arr=4',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.str).toBe('10')
    expect(data.int).toBe(5)
    expect(data.bool).toBe(true)
    expect(data.arr).toEqual([3, 4])
  })

  it('rejects string too short', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=n&int=5&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('str')
  })

  it('rejects string too long', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=loooooooooooooong&int=5&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('str')
  })

  it('rejects missing required parameter str', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?int=5&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('str')
  })

  it('rejects missing required parameter int', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('int')
  })

  it('rejects missing required parameter bool', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=5&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('bool')
  })

  it('rejects integer too small', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=-1&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('int')
  })

  it('rejects integer too large', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=11&bool=true&arr=1',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('int')
  })

  it('rejects missing required array parameter', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=5&bool=true',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.message).toContain('arr')
  })

  it('rejects array too large', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.paramTest?str=valid&int=5&bool=true&arr=1&arr=2&arr=3',
    )
    const response = await router.fetch(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.message).toContain('arr')
  })
})

// ============================================================================
// Procedure Tests (ported from xrpc-server/tests/procedures.test.ts)
// ============================================================================

describe('Procedures', () => {
  const io = {
    example: {
      pingOne: l.procedure(
        'io.example.pingOne',
        l.params({
          message: l.string(),
        }),
        l.payload(),
        l.payload('text/plain'),
      ),
      pingTwo: l.procedure(
        'io.example.pingTwo',
        l.params(),
        l.payload('text/plain'),
        l.payload('text/plain'),
      ),
      pingThree: l.procedure(
        'io.example.pingThree',
        l.params(),
        l.payload('application/octet-stream'),
        l.payload('application/octet-stream'),
      ),
      pingFour: l.procedure(
        'io.example.pingFour',
        l.params(),
        l.payload(
          'application/json',
          l.object({
            message: l.string(),
          }),
        ),
        l.payload(
          'application/json',
          l.object({
            message: l.string(),
          }),
        ),
      ),
    },
  }

  const handlers = {
    pingOne: (async ({ params }) => ({
      encoding: 'text/plain',
      body: params.message,
    })) as LexRouterMethodHandler<typeof io.example.pingOne>,
    pingTwo: (async ({ input }) => ({
      encoding: 'text/plain',
      body: input.body.body!,
    })) as LexRouterMethodHandler<typeof io.example.pingTwo>,
    pingThree: (async ({ input }) => ({
      encoding: 'application/octet-stream',
      body: input.body.body!,
    })) as LexRouterMethodHandler<typeof io.example.pingThree>,
    pingFour: (async ({ input }) => ({
      body: { message: input.body.message },
    })) as LexRouterMethodHandler<typeof io.example.pingFour>,
  }

  const router = new LexRouter()
    .add(io.example.pingOne, handlers.pingOne)
    .add(io.example.pingTwo, handlers.pingTwo)
    .add(io.example.pingThree, handlers.pingThree)
    .add(io.example.pingFour, handlers.pingFour)

  it('serves procedure with params returning text', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingOne?message=hello%20world',
      { method: 'POST' },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(await response.text()).toBe('hello world')
  })

  it('serves procedure with text input/output', async () => {
    const request = new Request('https://example.com/xrpc/io.example.pingTwo', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello world',
    })
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(await response.text()).toBe('hello world')
  })

  it('serves procedure with binary input/output', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingThree',
      {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: new TextEncoder().encode('hello world'),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'application/octet-stream',
    )
    const responseBytes = new Uint8Array(await response.arrayBuffer())
    expect(new TextDecoder().decode(responseBytes)).toBe('hello world')
  })

  it('serves procedure with JSON input/output', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingFour',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'hello world' }),
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    const data = await response.json()
    expect(data.message).toBe('hello world')
  })
})

// ============================================================================
// Query Tests (ported from xrpc-server/tests/queries.test.ts)
// ============================================================================

describe('Queries', () => {
  const io = {
    example: {
      pingOne: l.query(
        'io.example.pingOne',
        l.params({
          message: l.string(),
        }),
        l.payload('text/plain'),
      ),
      pingTwo: l.query(
        'io.example.pingTwo',
        l.params({
          message: l.string(),
        }),
        l.payload('application/octet-stream'),
      ),
      pingThree: l.query(
        'io.example.pingThree',
        l.params({
          message: l.string(),
        }),
        l.payload('application/json', l.object({ message: l.string() })),
      ),
    },
  }

  const handlers = {
    pingOne: (async ({ params }) => ({
      encoding: 'text/plain',
      body: params.message,
    })) satisfies LexRouterMethodHandler<typeof io.example.pingOne>,
    pingTwo: (async ({ params }) => ({
      encoding: 'application/octet-stream',
      body: new TextEncoder().encode(params.message),
    })) satisfies LexRouterMethodHandler<typeof io.example.pingTwo>,
    pingThree: (async ({ params }) => ({
      body: { message: params.message },
      headers: { 'x-test-header-name': 'test-value' },
    })) satisfies LexRouterMethodHandler<typeof io.example.pingThree>,
  }

  const router = new LexRouter()
    .add(io.example.pingOne, handlers.pingOne)
    .add(io.example.pingTwo, handlers.pingTwo)
    .add(io.example.pingThree, handlers.pingThree)

  it('serves query with text response', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingOne?message=hello%20world',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(await response.text()).toBe('hello world')
  })

  it('serves query with binary response', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingTwo?message=hello%20world',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'application/octet-stream',
    )
    const bytes = new Uint8Array(await response.arrayBuffer())
    expect(new TextDecoder().decode(bytes)).toBe('hello world')
  })

  it('serves query with JSON response and custom headers', async () => {
    const request = new Request(
      'https://example.com/xrpc/io.example.pingThree?message=hello%20world',
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('x-test-header-name')).toBe('test-value')
    const data = await response.json()
    expect(data.message).toBe('hello world')
  })

  it('rejects query with content-type header', async () => {
    // GET requests can't have a body, but they can have content-type headers
    // The server should reject queries that have content-type/content-length headers
    const request = new Request(
      'https://example.com/xrpc/io.example.pingOne?message=hello',
      {
        method: 'GET',
        headers: { 'content-type': 'application/json' },
      },
    )
    const response = await router.fetch(request)

    expect(response.status).toBe(400)
    const data = await response.json()
    expect(data.error).toBe('InvalidRequest')
  })
})

// ============================================================================
// Response Handling Tests (ported from xrpc-server/tests/responses.test.ts)
// ============================================================================

describe('Responses', () => {
  describe('Streaming Responses', () => {
    const io = {
      example: {
        readableStream: l.query(
          'io.example.readableStream',
          l.params({
            shouldErr: l.optional(l.boolean()),
          }),
          l.payload('application/vnd.ipld.car'),
        ),
      },
    }

    it('returns readable streams of bytes', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.readableStream
      > = async () => {
        const stream = new ReadableStream({
          start(controller) {
            for (let i = 0; i < 5; i++) {
              controller.enqueue(new Uint8Array([i]))
            }
            controller.close()
          },
        })

        return {
          encoding: 'application/vnd.ipld.car',
          body: stream,
        }
      }

      const router = new LexRouter().add(io.example.readableStream, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.readableStream',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe(
        'application/vnd.ipld.car',
      )

      const reader = response.body!.getReader()
      const chunks: number[] = []

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(...value)
      }
      expect(chunks).toEqual([0, 1, 2, 3, 4])
    })

    it('handles errors on readable streams of bytes', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.readableStream
      > = async ({ params }) => {
        const stream = new ReadableStream({
          start(controller) {
            for (let i = 0; i < 5; i++) {
              controller.enqueue(new Uint8Array([i]))
            }
            if (params.shouldErr) {
              controller.error(new Error('Stream error'))
            } else {
              controller.close()
            }
          },
        })

        return {
          encoding: 'application/vnd.ipld.car',
          body: stream,
        }
      }

      const router = new LexRouter().add(io.example.readableStream, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.readableStream?shouldErr=true',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)

      const reader = response.body!.getReader()
      await expect(async () => {
        while (true) {
          const { done } = await reader.read()
          if (done) break
        }
      }).rejects.toThrow('Stream error')
    })
  })

  describe('Empty Responses', () => {
    const io = {
      example: {
        emptyResponse: l.query(
          'io.example.emptyResponse',
          l.params(),
          l.payload(),
        ),
      },
    }

    it('handles responses with no body', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.emptyResponse
      > = async () => ({})

      const router = new LexRouter().add(io.example.emptyResponse, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.emptyResponse',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(response.body).toBeNull()
    })

    it('handles responses with headers but no body', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.emptyResponse
      > = async () => ({
        headers: { 'x-custom-header': 'value' },
      })

      const router = new LexRouter().add(io.example.emptyResponse, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.emptyResponse',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      expect(response.headers.get('x-custom-header')).toBe('value')
      expect(response.body).toBeNull()
    })
  })

  describe('Custom Response Objects', () => {
    const io = {
      example: {
        customResponse: l.query(
          'io.example.customResponse',
          l.params({
            status: l.integer(),
          }),
          l.payload(),
        ),
      },
    }

    it('allows returning custom Response objects', async () => {
      const handler: LexRouterMethodHandler<
        typeof io.example.customResponse
      > = async ({ params }) => {
        return new Response(JSON.stringify({ code: params.status }), {
          status: params.status,
          headers: { 'content-type': 'application/json' },
        })
      }

      const router = new LexRouter().add(io.example.customResponse, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.customResponse?status=201',
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(201)
      const data = await response.json()
      expect(data.code).toBe(201)
    })
  })
})

// ============================================================================
// Body Handling Tests (ported from xrpc-server/tests/bodies.test.ts)
// ============================================================================

describe('Body Handling', () => {
  describe('Input Validation', () => {
    const io = {
      example: {
        validationTest: l.procedure(
          'io.example.validationTest',
          l.params(),
          l.payload(
            'application/json',
            l.object({
              foo: l.string(),
              bar: l.optional(l.integer()),
              limit: l.optional(l.withDefault(l.integer(), 50)),
            }),
          ),
          l.payload(
            'application/json',
            l.object({
              foo: l.string(),
              bar: l.optional(l.integer()),
              limit: l.integer(),
            }),
          ),
        ),
      },
    }

    const handler: LexRouterMethodHandler<
      typeof io.example.validationTest
    > = async ({ input }) => ({
      body: input.body,
    })

    const router = new LexRouter().add(io.example.validationTest, handler)

    it('validates input and output bodies', async () => {
      const request = new Request(
        'https://example.com/xrpc/io.example.validationTest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ foo: 'hello', bar: 123 }),
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.foo).toBe('hello')
      expect(data.bar).toBe(123)
      expect(data.limit).toBe(50)
    })

    it('rejects missing required fields', async () => {
      const request = new Request(
        'https://example.com/xrpc/io.example.validationTest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.message).toContain('foo')
    })

    it('rejects wrong types', async () => {
      const request = new Request(
        'https://example.com/xrpc/io.example.validationTest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ foo: 123 }),
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.message).toContain('foo')
    })

    test.each([
      {
        note: 'malformed JSON',
        body: '{"foo": "hello"',
        message: expect.stringContaining('JSON'),
      },
      {
        note: 'JSON rejected by lex-json',
        body: '{"__proto__": {}}',
        message: 'Forbidden "__proto__" key',
      },
    ])(
      'rejects a body that cannot be parsed: $note',
      async ({ body, message }) => {
        const onHandlerError = vi.fn<HandlerErrorHook>()
        const router = new LexRouter({ onHandlerError }).add(
          io.example.validationTest,
          handler,
        )

        const request = new Request(
          'https://example.com/xrpc/io.example.validationTest',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          },
        )
        const response = await router.fetch(request)

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({
          error: 'InvalidRequest',
          message,
        })
        expect(onHandlerError).not.toHaveBeenCalled()
      },
    )

    it('rejects wrong content-type', async () => {
      const request = new Request(
        'https://example.com/xrpc/io.example.validationTest',
        {
          method: 'POST',
          headers: { 'content-type': 'image/jpeg' },
          body: new Uint8Array([1, 2, 3]),
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
    })
  })

  describe('Binary Data Support', () => {
    const io = {
      example: {
        blobTest: l.procedure(
          'io.example.blobTest',
          l.params(),
          l.payload('*/*'),
          l.payload('application/octet-stream'),
        ),
      },
    }

    const handler: LexRouterMethodHandler<typeof io.example.blobTest> = async ({
      input,
    }) => {
      return {
        encoding: 'application/octet-stream',
        body: new Uint8Array(await input.body.arrayBuffer()),
      }
    }

    const router = new LexRouter().add(io.example.blobTest, handler)

    it('supports ArrayBuffers', async () => {
      const bytes = new Uint8Array([1, 2, 3, 4, 5])
      const request = new Request(
        'https://example.com/xrpc/io.example.blobTest',
        {
          method: 'POST',
          // @NOTE content-type will default to application/octet-stream
          body: bytes,
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      const responseBytes = new Uint8Array(await response.arrayBuffer())
      expect(responseBytes).toEqual(bytes)
      expect(response.headers.get('content-type')).toBe(
        'application/octet-stream',
      )
    })

    it('supports empty payload', async () => {
      const bytes = new Uint8Array(0)
      const request = new Request(
        'https://example.com/xrpc/io.example.blobTest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: bytes,
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      const responseBytes = new Uint8Array(await response.arrayBuffer())
      expect(responseBytes).toEqual(bytes)
    })

    it('supports ReadableStream', async () => {
      const message = 'hello world'
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(message))
          controller.close()
        },
      })

      const request = new Request(
        'https://example.com/xrpc/io.example.blobTest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          // @ts-expect-error
          duplex: 'half',
          body: stream,
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      const responseBytes = new Uint8Array(await response.arrayBuffer())
      expect(new TextDecoder().decode(responseBytes)).toBe(message)
    })

    it('requires any parsable Content-Type for blob uploads', async () => {
      const bytes = new Uint8Array([1, 2, 3])
      const request = new Request(
        'https://example.com/xrpc/io.example.blobTest',
        {
          method: 'POST',
          headers: { 'content-type': 'some/thing' },
          body: bytes,
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
    })
  })

  describe('Edge Cases', () => {
    it('errors on missing Content-Type for JSON payload', async () => {
      const io = {
        example: {
          emptyContentType: l.procedure(
            'io.example.emptyContentType',
            l.params(),
            l.payload('application/json', l.object({ data: l.string() })),
            l.payload('application/json', l.object({ data: l.string() })),
          ),
        },
      }

      const handler: LexRouterMethodHandler<
        typeof io.example.emptyContentType
      > = async ({ input }) => ({
        body: { data: input.body!.data },
      })

      const router = new LexRouter().add(io.example.emptyContentType, handler)

      const request = new Request(
        'https://example.com/xrpc/io.example.emptyContentType',
        {
          method: 'POST',
          body: JSON.stringify({ data: 'test' }),
        },
      )

      const response = await router.fetch(request)

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toBe('InvalidRequest')
    })

    it('defaults to application/octet-stream for empty Content-Type', async () => {
      const io = {
        example: {
          emptyContentTypeBlob: l.procedure(
            'io.example.emptyContentTypeBlob',
            l.params(),
            l.payload('*/*'),
            l.payload('application/json', l.object({ encoding: l.string() })),
          ),
        },
      }

      const handler: LexRouterMethodHandler<
        typeof io.example.emptyContentTypeBlob
      > = async ({ input }) => ({
        body: { encoding: input.encoding },
      })

      const router = new LexRouter().add(
        io.example.emptyContentTypeBlob,
        handler,
      )

      const request = new Request(
        'https://example.com/xrpc/io.example.emptyContentTypeBlob',
        {
          method: 'POST',
          body: new Uint8Array([1, 2, 3]),
        },
      )
      const response = await router.fetch(request)

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(data.encoding).toBe('application/octet-stream')
    })
  })
})

describe('Subscription', () => {
  const io = {
    example: {
      subscribe: l.subscription(
        'io.example.subscribe',
        l.params({
          message: l.withDefault(l.string(), 'hello'),
        }),
        l.object({
          message: l.string(),
          count: l.integer(),
        }),
      ),
    },
  }

  it('handles subscriptions with cleanup', async () => {
    let sentCount = 0
    const maxMessages = 100

    const { resolve, promise: finallyPromise } = timeoutDeferred(5000)

    const router = new LexRouter({ upgradeWebSocket }).add(
      io.example.subscribe,
      async function* ({ params: { message }, signal }) {
        try {
          for (; sentCount < maxMessages;) {
            await scheduler.wait(5, { signal })
            yield { message, count: ++sentCount }
          }
        } finally {
          resolve()
        }
      },
    )

    await using server = await serve(router)

    const { port } = server.address() as AddressInfo
    const ws = new WebSocket(
      `ws://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
    )
    ws.binaryType = 'arraybuffer'
    const closePromise = new Promise<void>((resolve) => {
      ws.addEventListener('close', () => resolve(), { once: true })
    })

    const messages: unknown[] = []
    ws.addEventListener('message', (event) => {
      try {
        const bytes = new Uint8Array(event.data as ArrayBuffer)
        const data = [...decodeAll(bytes)]
        messages.push(data)
      } catch (err) {
        messages.push(err)
      }
      if (messages.length >= 3) {
        ws.close()
      }
    })

    await Promise.all([finallyPromise, closePromise])

    expect(messages.slice(0, 3)).toStrictEqual([
      [{ op: 1 }, { message: 'ping', count: 1 }],
      [{ op: 1 }, { message: 'ping', count: 2 }],
      [{ op: 1 }, { message: 'ping', count: 3 }],
    ])

    expect(messages.length).toBeGreaterThanOrEqual(3)
    expect(sentCount).toBeGreaterThanOrEqual(3)
    expect(sentCount).toBeLessThan(maxMessages)
  })

  it.each([
    { perMessageDeflate: undefined, extensions: '' },
    { perMessageDeflate: false, extensions: '' },
    { perMessageDeflate: true, extensions: 'permessage-deflate' },
    {
      perMessageDeflate: { serverNoContextTakeover: true, threshold: 0 },
      extensions: 'permessage-deflate',
    },
  ])(
    'negotiates "$extensions" with perMessageDeflate: $perMessageDeflate',
    async ({ perMessageDeflate, extensions }) => {
      const router = new LexRouter({ upgradeWebSocket }).add(
        io.example.subscribe,
        async function* ({ params: { message } }) {
          for (let count = 1; count <= 3; count++) yield { message, count }
        },
      )

      await using server = await serve(router, { port: 0, perMessageDeflate })

      const { port } = server.address() as AddressInfo
      // ws clients offer permessage-deflate by default
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
      )
      ws.binaryType = 'arraybuffer'

      const messages: unknown[] = []
      ws.addEventListener('message', (event) => {
        const bytes = new Uint8Array(event.data as ArrayBuffer)
        messages.push([...decodeAll(bytes)])
      })

      const code = await new Promise<number>((resolve) => {
        ws.addEventListener('close', (event) => resolve(event.code), {
          once: true,
        })
      })

      expect(ws.extensions).toBe(extensions)
      expect(code).toBe(1000)
      expect(messages).toStrictEqual([
        [{ op: 1 }, { message: 'ping', count: 1 }],
        [{ op: 1 }, { message: 'ping', count: 2 }],
        [{ op: 1 }, { message: 'ping', count: 3 }],
      ])
    },
  )

  it('closes subscriptions with 1001 when the server terminates', async () => {
    let handlerSignal: AbortSignal | undefined
    const handlerDone = defer()

    const serverSockets: WebSocket[] = []
    const router = new LexRouter({
      upgradeWebSocket: (request) => {
        const result = upgradeWebSocket(request)
        serverSockets.push(result.socket as unknown as WebSocket)
        return result
      },
    }).add(io.example.subscribe, async function* ({ signal }) {
      handlerSignal = signal
      try {
        yield { message: 'ping', count: 1 }
        await scheduler.wait(60_000, { signal })
      } finally {
        handlerDone.resolve()
      }
    })

    const gracefulTerminationTimeout = 2_000
    const server = await serve(router, { port: 0, gracefulTerminationTimeout })

    const { port } = server.address() as AddressInfo
    const ws = new WebSocket(`ws://localhost:${port}/xrpc/io.example.subscribe`)
    await once(ws, 'message')

    const clientClose = once(ws, 'close')
    const serverClose = once(serverSockets[0], 'close')

    const start = performance.now()
    await server.terminate()
    expect(performance.now() - start).toBeLessThan(gracefulTerminationTimeout)

    // Client was sent a 1001 close frame
    expect((await clientClose)[0]).toBe(1001)
    // Server received the client's close frame (1006 if it was destroyed first)
    expect((await serverClose)[0]).toBe(1001)

    await handlerDone.promise
    expect(handlerSignal?.aborted).toBe(true)
  })

  it('finalizes all subscriptions when the server terminates', async () => {
    const subscriberCount = 3
    let finalized = 0

    const router = new LexRouter({ upgradeWebSocket }).add(
      io.example.subscribe,
      async function* ({ signal, params: { message } }) {
        let count = 0
        try {
          while (true) {
            yield { message, count: ++count }
          }
        } finally {
          assert(signal.aborted)
          finalized++
        }
      },
    )

    const server = await serve(router, { port: 0 })

    const { port } = server.address() as AddressInfo
    const sockets = Array.from(
      { length: subscriberCount },
      () => new WebSocket(`ws://localhost:${port}/xrpc/io.example.subscribe`),
    )

    // Make sure every subscription is running
    await Promise.all(sockets.map((ws) => once(ws, 'message')))
    expect(finalized).toBe(0)

    await server.terminate()

    expect(finalized).toBe(subscriberCount)
  })

  it('returns 405 for non-GET request', async () => {
    const router = new LexRouter({ upgradeWebSocket }).add(
      io.example.subscribe,
      async function* () {},
    )

    await using server = await serve(router)
    const { port } = server.address() as AddressInfo

    const response = await fetch(
      `http://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
      { method: 'POST' },
    )

    expect(response.status).toBe(405)
    const data = await response.json()
    expect(data.error).toBe('InvalidRequest')
    expect(data.message).toBe('Method not allowed')
  })

  it('returns 426 for non-WebSocket request', async () => {
    const router = new LexRouter({ upgradeWebSocket }).add(
      io.example.subscribe,
      async function* () {},
    )

    await using server = await serve(router)
    const { port } = server.address() as AddressInfo

    const response = await fetch(
      `http://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
      { method: 'GET' },
    )

    expect(response.status).toBe(426)
    expect(response.headers.get('upgrade')).toBe('websocket')
    expect(response.headers.get('connection')).toBe('Upgrade')
    const data = await response.json()
    expect(data.error).toBe('InvalidRequest')
    expect(data.message).toBe(
      'XRPC subscriptions are only available over WebSocket',
    )
  })

  it('closes with 1003 when client sends a message to the subscription', async () => {
    const router = new LexRouter({ upgradeWebSocket }).add(
      io.example.subscribe,
      async function* ({ signal }) {
        while (true) {
          await scheduler.wait(50, { signal })
          yield { message: 'ping', count: 1 }
        }
      },
    )

    await using server = await serve(router)
    const { port } = server.address() as AddressInfo

    const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(5000)

    const ws = new WebSocket(
      `ws://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
    )
    ws.addEventListener('open', () => {
      ws.send('unexpected message from client')
    })
    ws.addEventListener('error', reject)
    ws.addEventListener('close', resolve)

    const { code } = await promise

    expect(code).toBe(1003)
  })

  describe('error close codes', () => {
    const subscribeWithErrors = l.subscription(
      'io.example.subscribeWithErrors',
      l.params(),
      l.object({ message: l.string() }),
      ['FutureCursor', 'ConsumerTooSlow'],
    )

    it('closes with 1008 and sends error frame for known LexError', async () => {
      const router = new LexRouter({ upgradeWebSocket }).add(
        subscribeWithErrors,
        async function* () {
          yield await Promise.reject(
            new LexError('FutureCursor', 'Too far in the future'),
          )
        },
      )

      await using server = await serve(router)
      const { port } = server.address() as AddressInfo

      const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(
        5000,
      )
      const receivedFrames: unknown[][] = []

      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribeWithErrors`,
      )
      ws.binaryType = 'arraybuffer'
      ws.addEventListener('message', (event) => {
        const bytes = new Uint8Array(event.data as ArrayBuffer)
        receivedFrames.push([...decodeAll(bytes)])
      })
      ws.addEventListener('close', resolve)
      ws.addEventListener('error', reject)

      const { code } = await promise

      expect(code).toBe(1008)
      expect(receivedFrames).toHaveLength(1)
      const [header, body] = receivedFrames[0]
      expect(header).toEqual({ op: -1 })
      expect(body).toMatchObject({ error: 'FutureCursor' })
    })

    it('closes with 1011 and sends InternalServerError frame for unknown error', async () => {
      const router = new LexRouter({ upgradeWebSocket }).add(
        subscribeWithErrors,
        async function* () {
          yield await Promise.reject(new Error('unexpected failure'))
        },
      )

      await using server = await serve(router)
      const { port } = server.address() as AddressInfo

      const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(
        5000,
      )
      const receivedFrames: unknown[][] = []

      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribeWithErrors`,
      )
      ws.binaryType = 'arraybuffer'
      ws.addEventListener('message', (event) => {
        const bytes = new Uint8Array(event.data as ArrayBuffer)
        receivedFrames.push([...decodeAll(bytes)])
      })
      ws.addEventListener('close', resolve)
      ws.addEventListener('error', reject)

      const { code } = await promise

      expect(code).toBe(1011)
      expect(receivedFrames).toHaveLength(1)
      const [header, body] = receivedFrames[0]
      expect(header).toEqual({ op: -1 })
      expect(body).toMatchObject({ error: 'InternalServerError' })
    })

    it('closes with 1011 for a LexError not listed in method.errors', async () => {
      const router = new LexRouter({ upgradeWebSocket }).add(
        subscribeWithErrors,
        async function* () {
          yield await Promise.reject(
            new LexError('SomeOtherError', 'Not a declared error'),
          )
        },
      )

      await using server = await serve(router)
      const { port } = server.address() as AddressInfo

      const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(
        5000,
      )

      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribeWithErrors`,
      )
      ws.addEventListener('close', resolve)
      ws.addEventListener('error', reject)

      const { code } = await promise

      expect(code).toBe(1011)
    })
  })

  describe('onSocketError hook', () => {
    it('calls onSocketError when the generator throws a non-abort error', async () => {
      const onSocketError = vi.fn<SocketErrorHook>()
      const router = new LexRouter({ upgradeWebSocket, onSocketError }).add(
        io.example.subscribe,
        async function* () {
          yield await Promise.reject(new Error('generator failure'))
        },
      )

      await using server = await serve(router)
      const { port } = server.address() as AddressInfo

      const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(
        5000,
      )
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
      )
      ws.addEventListener('close', resolve)
      ws.addEventListener('error', reject)

      await promise

      expect(onSocketError).toHaveBeenCalledTimes(1)
      const ctx = onSocketError.mock.calls[0][0]
      expect(ctx.error).toBeInstanceOf(Error)
      expect(ctx.method).toBeDefined()
      expect(ctx.request).toBeDefined()
    })

    it('does not call onSocketError when the error matches the abort reason', async () => {
      const onSocketError = vi.fn<SocketErrorHook>()
      const router = new LexRouter({ upgradeWebSocket, onSocketError }).add(
        io.example.subscribe,
        async function* ({ signal }) {
          // Wait for abort, then throw with the abort reason as cause
          await new Promise<void>((_, reject) => {
            signal.addEventListener('abort', () => {
              reject(new Error('aborted', { cause: signal.reason }))
            })
          })
          yield { message: 'never', count: 0 }
        },
      )

      await using server = await serve(router)
      const { port } = server.address() as AddressInfo

      const { resolve, reject, promise } = timeoutDeferred<{ code: number }>(
        5000,
      )
      const ws = new WebSocket(
        `ws://localhost:${port}/xrpc/io.example.subscribe?message=ping`,
      )
      // Close from the client side to trigger the abort
      ws.addEventListener('open', () => ws.close())
      ws.addEventListener('close', resolve)
      ws.addEventListener('error', reject)

      await promise

      expect(onSocketError).not.toHaveBeenCalled()
    })
  })
})

function defer<T = void>() {
  let res: (value: T | PromiseLike<T>) => void
  let rej: (err: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    res = resolve
    rej = reject
  })
  return { resolve: res!, reject: rej!, promise }
}

function timeoutDeferred<T = void>(ms: number) {
  const { resolve, reject, promise } = defer<T>()
  const to = setTimeout(() => reject(new Error('Timed out')), ms).unref()
  return {
    resolve,
    reject,
    promise: promise.finally(() => clearTimeout(to)),
  }
}
