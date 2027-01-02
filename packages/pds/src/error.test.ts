import type { Request, Response } from 'express'
import { describe, expect, it, vi } from 'vitest'
import { UseDpopNonceError } from '@atproto/oauth-provider/errors'
import { RequestLimitExceededError } from '@atproto-labs/fetch-node'
import { errorHandler } from './error.js'

function mockResponse() {
  return {
    headersSent: false,
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    appendHeader: vi.fn(),
  }
}

function handle(err: unknown, res: ReturnType<typeof mockResponse>) {
  const next = vi.fn()
  errorHandler(err, {} as Request, res as unknown as Response, next)
  expect(next).not.toHaveBeenCalled()
}

describe(errorHandler, () => {
  it('turns unknown errors into 500s.', () => {
    const res = mockResponse()

    handle(new Error('Oops!'), res)

    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({
      error: 'InternalServerError',
      message: 'Internal Server Error',
    })
    expect(res.appendHeader).not.toHaveBeenCalled()
  })

  it('sends the headers of an OAuth error and exposes them', () => {
    const res = mockResponse()
    const err = new UseDpopNonceError().toWwwAuthenticateError()

    handle(err, res)

    expect(res.status).toHaveBeenCalledWith(err.status)
    expect(res.appendHeader.mock.calls).toEqual([
      ['www-authenticate', err.wwwAuthenticateHeader],
      ['Access-Control-Expose-Headers', 'www-authenticate'],
    ])
  })

  it('answers a request that the limiter turned away with 503 and Retry-After', () => {
    const res = mockResponse()
    const err = new TypeError('fetch failed', {
      cause: new RequestLimitExceededError(1500),
    })

    handle(err, res)

    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith({
      error: 'NotEnoughResources',
      message: 'Too many requests to the upstream service',
    })
    expect(res.appendHeader.mock.calls).toEqual([
      ['retry-after', '2'],
      ['Access-Control-Expose-Headers', 'retry-after'],
    ])
  })

  it('finds the limiter error however deep in the cause chain', () => {
    const res = mockResponse()
    let err: Error = new RequestLimitExceededError(1500)
    for (let i = 0; i < 12; i++) err = new Error('wrapper', { cause: err })

    handle(err, res)

    expect(res.status).toHaveBeenCalledWith(503)
  })

  it('stops at a cause chain that loops', () => {
    const res = mockResponse()
    const a = new Error('a')
    a.cause = new Error('b', { cause: a })

    handle(a, res)

    expect(res.status).toHaveBeenCalledWith(500)
  })
})
