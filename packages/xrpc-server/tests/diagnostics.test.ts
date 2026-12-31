import {
  type TracingChannelSubscribers,
  subscribe,
  tracingChannel,
  unsubscribe,
} from 'node:diagnostics_channel'
import { expect, test } from 'vitest'
import { MINUTE } from '@atproto/common'
import type { LexiconDoc } from '@atproto/lexicon'
import * as xrpcServer from '../src/index.js'
import {
  MemoryRateLimiter,
  XRPC_REQUEST_CHANNEL,
  XRPC_STEP_CHANNELS,
  type XrpcRequestMessage,
  type XrpcStep,
  type XrpcStepMessage,
} from '../src/index.js'
import { serveFixture } from './_fixtures.js'
import { basicAuthHeaders, createBasicAuth } from './_util.js'

const LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.procedure',
    defs: {
      main: {
        type: 'procedure',
        input: {
          encoding: 'application/json',
          schema: { type: 'object', properties: {} },
        },
        output: {
          encoding: 'application/json',
          schema: { type: 'object', properties: {} },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.query',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['count'],
          properties: { count: { type: 'integer' } },
        },
        output: { encoding: 'application/json' },
      },
    },
  },
]

const CREDENTIALS = { username: 'admin', password: 'password' }

type Event =
  | ['request', XrpcRequestMessage['route'], string | undefined]
  | [XrpcStep, keyof TracingChannelSubscribers<object>, unknown?]

const it = test
  .extend('origin', { scope: 'file' }, serveFixture(createXrpcServer))
  .extend('events', ({}, { onCleanup }) => {
    const events: Event[] = []
    const stack = new DisposableStack()
    onCleanup(() => stack.dispose())

    const onRequest = (message: unknown) => {
      const { route, nsid } = message as XrpcRequestMessage
      events.push(['request', route, nsid])
    }
    subscribe(XRPC_REQUEST_CHANNEL, onRequest)
    stack.defer(() => unsubscribe(XRPC_REQUEST_CHANNEL, onRequest))

    for (const [step, name] of Object.entries(XRPC_STEP_CHANNELS)) {
      const channel = tracingChannel<unknown, XrpcStepMessage>(name)
      const subscribers: TracingChannelSubscribers<XrpcStepMessage> = {
        start: () => events.push([step as XrpcStep, 'start']),
        end: () => events.push([step as XrpcStep, 'end']),
        asyncStart: () => {},
        asyncEnd: ({ result }) =>
          events.push([step as XrpcStep, 'asyncEnd', result]),
        error: ({ error }) =>
          events.push([
            step as XrpcStep,
            'error',
            (error as xrpcServer.XRPCError).statusCode,
          ]),
      }
      channel.subscribe(subscribers)
      stack.defer(() => channel.unsubscribe(subscribers))
    }

    return events
  })

function createXrpcServer() {
  const server = xrpcServer.createServer(LEXICONS, {
    catchall: (req, res) => {
      if (req.url.includes('fail')) {
        throw new xrpcServer.InvalidRequestError('failed')
      }
      res.json({ from: 'catchall' })
    },
    rateLimits: {
      creator: (opts) => new MemoryRateLimiter(opts),
      global: [{ name: 'global', durationMs: 5 * MINUTE, points: 1000 }],
    },
  })
  server.method('io.example.procedure', {
    auth: createBasicAuth(CREDENTIALS),
    handler: () => ({ encoding: 'application/json', body: { from: 'method' } }),
  })
  server.method('io.example.query', () => ({
    encoding: 'application/json',
    body: { from: 'method' },
  }))
  return server
}

it('reports the steps of a request to a method, in order', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.procedure`, {
    method: 'POST',
    headers: {
      ...basicAuthHeaders(CREDENTIALS),
      'content-type': 'application/json',
    },
    body: '{}',
  })
  expect(res.status).toBe(200)

  expect(events).toEqual([
    ['request', 'method', 'io.example.procedure'],
    ['auth', 'start'],
    ['auth', 'end'],
    [
      'auth',
      'asyncEnd',
      expect.objectContaining({ credentials: { username: 'admin' } }),
    ],
    ['input', 'start'],
    ['input', 'end'],
    ['input', 'asyncEnd', { encoding: 'application/json', body: {} }],
    ['rate_limit', 'start'],
    ['rate_limit', 'end'],
    ['rate_limit', 'asyncEnd', undefined],
    ['handler', 'start'],
    ['handler', 'end'],
    [
      'handler',
      'asyncEnd',
      { encoding: 'application/json', body: { from: 'method' } },
    ],
  ])
})

it('reports the step a request fails at, and none after it', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.procedure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  expect(res.status).toBe(401)

  expect(events).toEqual([
    ['request', 'method', 'io.example.procedure'],
    ['auth', 'start'],
    ['auth', 'end'],
    ['auth', 'error', 401],
    ['auth', 'asyncEnd', undefined],
  ])
})

it('reports no step for a request whose parameters are invalid', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.query`)
  expect(res.status).toBe(400)

  expect(events).toEqual([['request', 'method', 'io.example.query']])
})

it('reports the requested NSID and the steps of a request to the catchall', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.proxied`)
  expect(res.status).toBe(200)

  expect(events).toEqual([
    ['request', 'catchall', 'io.example.proxied'],
    ['rate_limit', 'start'],
    ['rate_limit', 'end'],
    ['rate_limit', 'asyncEnd', undefined],
    ['handler', 'start'],
    ['handler', 'end'],
    ['handler', 'asyncEnd', undefined],
  ])
})

it('reports the failure of the catchall handler', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.fail`)
  expect(res.status).toBe(400)

  expect(events.slice(-3)).toEqual([
    ['handler', 'end'],
    ['handler', 'error', 400],
    ['handler', 'asyncEnd', undefined],
  ])
})

it('reports a request to the catchall with a malformed NSID', async ({
  origin,
  events,
}) => {
  const res = await fetch(`${origin}/xrpc/io..example`)
  expect(res.status).toBe(400)

  expect(events).toEqual([['request', 'catchall', undefined]])
})
