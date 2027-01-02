import { describe, expect, test } from 'vitest'
import type { LexiconDoc } from '@atproto/lexicon'
import { XRPCError, XRPCInvalidResponseError, XrpcClient } from '@atproto/xrpc'
import * as xrpcServer from '../src/index.js'
import { serveFixture, serverUrl } from './_fixtures.js'
import { createServer } from './_util.js'

const UPSTREAM_LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.upstreamInvalidResponse',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['expectedValue'],
            properties: {
              expectedValue: { type: 'string' },
            },
          },
        },
      },
    },
  },
]

const LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.error',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          properties: {
            which: { type: 'string', default: 'foo' },
          },
        },
        errors: [{ name: 'Foo' }, { name: 'Bar' }],
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.throwFalsyValue',
    defs: {
      main: {
        type: 'query',
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.query',
    defs: {
      main: {
        type: 'query',
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.procedure',
    defs: {
      main: {
        type: 'procedure',
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.invalidResponse',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['expectedValue'],
            properties: {
              expectedValue: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.invalidUpstreamResponse',
    defs: {
      main: {
        type: 'query',
      },
    },
  },
]

const MISMATCHED_LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.query',
    defs: {
      main: {
        type: 'procedure',
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.procedure',
    defs: {
      main: {
        type: 'query',
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.doesNotExist',
    defs: {
      main: {
        type: 'query',
      },
    },
  },
]

const it = test
  .extend(
    'upstreamUrl',
    { scope: 'file' },
    serveFixture(() => {
      const upstreamServer = xrpcServer.createServer(UPSTREAM_LEXICONS, {
        validateResponse: false,
      }) // disable validateResponse to test client validation
      upstreamServer.method('io.example.upstreamInvalidResponse', () => {
        return { encoding: 'json', body: { something: 'else' } }
      })
      return upstreamServer
    }),
  )
  .extend(
    'upstreamClient',
    { scope: 'file' },
    ({ upstreamUrl }) => new XrpcClient(upstreamUrl, UPSTREAM_LEXICONS),
  )
  .extend(
    'url',
    { scope: 'file' },
    async ({ upstreamClient }, { onCleanup }) => {
      const server = xrpcServer.createServer(LEXICONS, {
        validateResponse: false,
      }) // disable validateResponse to test client validation
      server.method('io.example.error', (ctx) => {
        if (ctx.params.which === 'foo') {
          throw new xrpcServer.InvalidRequestError('It was this one!', 'Foo')
        } else if (ctx.params.which === 'headers') {
          const headers = new Headers({ 'Retry-After': '7' })
          headers.append('Set-Cookie', 'a=1')
          headers.append('Set-Cookie', 'b=2')
          throw new xrpcServer.XRPCError(
            xrpcServer.ResponseType.RateLimitExceeded,
            'Slow down',
            undefined,
            { headers },
          )
        } else if (ctx.params.which === 'nonce') {
          // As an auth verifier does, before the error is thrown.
          ctx.res.setHeader('DPoP-Nonce', 'n1')
          ctx.res.appendHeader('Access-Control-Expose-Headers', 'DPoP-Nonce')
          throw new xrpcServer.XRPCError(
            xrpcServer.ResponseType.AuthenticationRequired,
            'Use a nonce',
            'use_dpop_nonce',
            { headers: new Headers({ 'WWW-Authenticate': 'DPoP' }) },
          )
        } else if (ctx.params.which === 'expose') {
          throw new xrpcServer.XRPCError(
            xrpcServer.ResponseType.RateLimitExceeded,
            'Slow down',
            undefined,
            {
              headers: new Headers({
                'Retry-After': '7',
                // A header that is set elsewhere
                'Access-Control-Expose-Headers': 'X-Foo',
              }),
            },
          )
        } else if (ctx.params.which === 'bar') {
          return { status: 400, error: 'Bar', message: 'It was that one!' }
        } else {
          return { status: 400 }
        }
      })
      server.method('io.example.throwFalsyValue', () => {
        throw ''
      })
      server.method('io.example.query', () => {
        return undefined
      })
      // @ts-ignore We're intentionally giving the wrong response! -prf
      server.method('io.example.invalidResponse', () => {
        return { encoding: 'json', body: { something: 'else' } }
      })
      server.method('io.example.invalidUpstreamResponse', async () => {
        await upstreamClient.call('io.example.upstreamInvalidResponse')
        return {
          encoding: 'json',
        }
      })
      server.method('io.example.procedure', () => {
        return undefined
      })

      const s = await createServer(server)
      onCleanup(() => s[Symbol.asyncDispose]())
      return serverUrl(s)
    },
  )
  .extend(
    'client',
    { scope: 'file' },
    ({ url }) => new XrpcClient(url, LEXICONS),
  )
  .extend(
    'badClient',
    { scope: 'file' },
    ({ url }) => new XrpcClient(url, MISMATCHED_LEXICONS),
  )

describe('Errors', () => {
  it('serves requests', async ({ client }) => {
    try {
      await client.call('io.example.error', {
        which: 'foo',
      })
      throw new Error('Didnt throw')
    } catch (e) {
      expect(e).toBeInstanceOf(XRPCError)
      expect((e as XRPCError).success).toBeFalsy()
      expect((e as XRPCError).error).toBe('Foo')
      expect((e as XRPCError).message).toBe('It was this one!')
    }
    try {
      await client.call('io.example.error', {
        which: 'bar',
      })
      throw new Error('Didnt throw')
    } catch (e) {
      expect(e).toBeInstanceOf(XRPCError)
      expect((e as XRPCError).success).toBeFalsy()
      expect((e as XRPCError).error).toBe('Bar')
      expect((e as XRPCError).message).toBe('It was that one!')
    }
    try {
      await client.call('io.example.throwFalsyValue')
      throw new Error('Didnt throw')
    } catch (e) {
      expect(e).toBeInstanceOf(XRPCError)
      expect((e as XRPCError).success).toBeFalsy()
      expect((e as XRPCError).error).toBe('InternalServerError')
      expect((e as XRPCError).message).toBe('Internal Server Error')
    }
    try {
      await client.call('io.example.error', {
        which: 'other',
      })
      throw new Error('Didnt throw')
    } catch (e) {
      expect(e).toBeInstanceOf(XRPCError)
      expect((e as XRPCError).success).toBeFalsy()
      expect((e as XRPCError).error).toBe('InvalidRequest')
      expect((e as XRPCError).message).toBe('Invalid Request')
    }
    try {
      await client.call('io.example.invalidResponse')
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e).toBeInstanceOf(XRPCInvalidResponseError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('Invalid Response')
      expect(e.message).toBe(
        'The server gave an invalid response and may be out of date.',
      )
      const err = e as XRPCInvalidResponseError
      expect(err.validationError.message).toBe(
        'Output must have the property "expectedValue"',
      )
      expect(err.responseBody).toStrictEqual({ something: 'else' })
    }
    try {
      await client.call('io.example.invalidUpstreamResponse')
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect((e as XRPCError).status).toBe(500)
      expect((e as XRPCError).success).toBeFalsy()
      expect((e as XRPCError).error).toBe('InternalServerError')
      expect((e as XRPCError).message).toBe('Internal Server Error')
    }
  })

  it('sends the headers of a thrown error and exposes them', async ({
    url,
  }) => {
    const res = await fetch(`${url}/xrpc/io.example.error?which=headers`)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('7')
    expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
    expect(res.headers.get('access-control-expose-headers')).toBe('retry-after')
    expect(await res.json()).toEqual({
      error: 'RateLimitExceeded',
      message: 'Slow down',
    })
  })

  it('keeps the headers exposed before the error was thrown', async ({
    url,
  }) => {
    const res = await fetch(`${url}/xrpc/io.example.error?which=nonce`)
    expect(res.status).toBe(401)
    expect(res.headers.get('dpop-nonce')).toBe('n1')
    expect(res.headers.get('www-authenticate')).toBe('DPoP')
    expect(res.headers.get('access-control-expose-headers')).toBe(
      'DPoP-Nonce, www-authenticate',
    )
  })

  it('also exposes the headers that a thrown error lists to expose', async ({
    url,
  }) => {
    const res = await fetch(`${url}/xrpc/io.example.error?which=expose`)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('7')
    expect(res.headers.get('access-control-expose-headers')).toBe(
      'x-foo, retry-after',
    )
  })

  it('serves error for missing/mismatch schemas', async ({
    client,
    badClient,
  }) => {
    await client.call('io.example.query') // No error
    await client.call('io.example.procedure') // No error
    try {
      await badClient.call('io.example.query')
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('InvalidRequest')
      expect(e.message).toBe('Incorrect HTTP method (POST) expected GET')
    }
    try {
      await badClient.call('io.example.procedure')
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('InvalidRequest')
      expect(e.message).toBe('Incorrect HTTP method (GET) expected POST')
    }
    try {
      await badClient.call('io.example.doesNotExist')
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('MethodNotImplemented')
      expect(e.message).toBe('Method Not Implemented')
    }
  })
})
