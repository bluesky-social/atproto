import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { ROOT_CONTEXT } from '@opentelemetry/api'
import { RPCType, setRPCMetadata } from '@opentelemetry/core'
import { assert, describe, expect, test, vi } from 'vitest'
import {
  XrpcRequestState,
  attachXrpcRequestState,
  getXrpcRequestState,
  markXrpcForwarded,
  startXrpcUpstreamCall,
  suppressXrpcUpstreamTracking,
} from './request-state.js'

// A clock the tests move by hand, read through performance.now()
const it = test.extend('clock', ({}, { onCleanup }) => {
  const clock = { now: 0 }
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
  onCleanup(() => spy[Symbol.dispose]())
  return clock
})

function createRequest(res: { destroyed: boolean } = { destroyed: false }) {
  const state = new XrpcRequestState(res as ServerResponse, 'default')
  const rpcMetadata = { type: RPCType.HTTP as const, span: undefined as never }
  attachXrpcRequestState(state, rpcMetadata)
  const ctx = setRPCMetadata(ROOT_CONTEXT, rpcMetadata)
  return { state, ctx }
}

describe(XrpcRequestState, () => {
  it('counts overlapping upstream calls once', ({ clock }) => {
    const { state, ctx } = createRequest()

    clock.now = 10
    const endA = startXrpcUpstreamCall(ctx)
    clock.now = 50
    const endB = startXrpcUpstreamCall(ctx)
    clock.now = 150
    endA?.()
    clock.now = 200
    endB?.()
    clock.now = 300
    state.onHeaders(clock.now)

    expect(state.calledUpstream).toBe(true)
    expect(state.upstreamTimeAtHeaders).toBe(190)
  })

  it('clips calls still in flight to the headers', ({ clock }) => {
    const { state, ctx } = createRequest()

    clock.now = 10
    const end = startXrpcUpstreamCall(ctx)
    clock.now = 100
    state.onHeaders(clock.now)
    clock.now = 500
    end?.()

    expect(state.upstreamTimeAtHeaders).toBe(90)
  })

  it('reads the upstream time of a request that has no headers', ({
    clock,
  }) => {
    const { state, ctx } = createRequest()

    clock.now = 10
    startXrpcUpstreamCall(ctx)

    expect(state.upstreamTimeAt(60)).toBe(50)
  })

  it('ignores calls started after the headers', () => {
    const { state, ctx } = createRequest()
    state.onHeaders(performance.now())

    expect(startXrpcUpstreamCall(ctx)).toBeUndefined()
    expect(state.calledUpstream).toBe(false)
  })

  it('ignores calls in a suppressed context', () => {
    const { state, ctx } = createRequest()

    expect(startXrpcUpstreamCall(suppressXrpcUpstreamTracking(ctx))).toBe(
      undefined,
    )
    expect(state.calledUpstream).toBe(false)
  })

  it('ignores calls outside of a request', () => {
    expect(startXrpcUpstreamCall(ROOT_CONTEXT)).toBeUndefined()
  })

  test.each([
    {
      note: 'a call failing after the headers is the server’s',
      failed: true,
      afterHeaders: true,
      destroyed: false,
      expected: true,
    },
    {
      note: 'a call failing before the headers is not',
      failed: true,
      afterHeaders: false,
      destroyed: false,
      expected: false,
    },
    {
      note: 'a call failing once the client is gone is not',
      failed: true,
      afterHeaders: true,
      destroyed: true,
      expected: false,
    },
    {
      note: 'a call succeeding is not',
      failed: false,
      afterHeaders: true,
      destroyed: false,
      expected: false,
    },
  ])('$note', ({ failed, afterHeaders, destroyed, expected }) => {
    const res = { destroyed: false }
    const { state, ctx } = createRequest(res)

    const end = startXrpcUpstreamCall(ctx)
    assert(end)
    if (afterHeaders) state.onHeaders(performance.now())
    res.destroyed = destroyed
    end(failed)

    expect(state.failedAfterHeaders).toBe(expected)
  })

  it('attributes output stream failures to the server while the response is open', () => {
    const res = { destroyed: false }
    const { state } = createRequest(res)

    const stream = new Readable({ read() {} })
    stream.on('error', () => {})
    state.monitorOutputStream(stream)

    res.destroyed = true
    stream.emit('error', new Error('after the client left'))
    expect(state.failedAfterHeaders).toBe(false)

    res.destroyed = false
    stream.emit('error', new Error('upstream failed'))
    expect(state.failedAfterHeaders).toBe(true)
  })
})

describe(markXrpcForwarded, () => {
  it('marks the request as forwarded', () => {
    const req = {} as IncomingMessage
    const { state } = createRequest()
    attachXrpcRequestState(state, req)

    markXrpcForwarded(req)

    expect(getXrpcRequestState(req)?.forwarded).toBe(true)
  })

  it('does nothing without XRPC metrics', () => {
    const req = {} as IncomingMessage

    markXrpcForwarded(req)

    expect(getXrpcRequestState(req)).toBeUndefined()
  })
})
