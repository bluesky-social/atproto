import { describe, expect, test, vi } from 'vitest'
import type {
  DispatchController,
  DispatchControllerHandler,
} from './dispatch-handler.js'
import {
  RequestTimeoutError,
  requestTimeoutInterceptor,
} from './request-timeout.js'

describe(requestTimeoutInterceptor, () => {
  const it = test.extend('fakeTimers', { auto: true }, ({}, { onCleanup }) => {
    vi.useFakeTimers()
    onCleanup(() => void vi.useRealTimers())
  })

  const setup = (dispatchImpl?: () => boolean) => {
    const dispatched: DispatchControllerHandler[] = []
    const dispatch = requestTimeoutInterceptor(100)((_opts, handler) => {
      dispatched.push(handler)
      return dispatchImpl ? dispatchImpl() : true
    })
    const controller = () => {
      const c = {
        aborted: false,
        paused: false,
        reason: null as Error | null,
        abort: vi.fn((reason: Error) => {
          c.aborted = true
          c.reason = reason
        }),
        pause: () => {},
        resume: () => {},
      }
      return c
    }
    return {
      dispatch: (handler: DispatchControllerHandler) =>
        dispatch({ origin: 'http://x', path: '/', method: 'GET' }, handler),
      dispatched,
      controller,
    }
  }

  it('aborts a request whose response has not started in time', () => {
    const { dispatch, dispatched, controller } = setup()
    const handler = { onRequestStart: vi.fn() }
    const c = controller()

    dispatch(handler)
    dispatched[0].onRequestStart!(c as DispatchController, {})
    expect(handler.onRequestStart).toHaveBeenCalledWith(c, {})

    vi.advanceTimersByTime(99)
    expect(c.abort).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(c.abort).toHaveBeenCalledWith(expect.any(RequestTimeoutError))
  })

  it('aborts a request that starts after the timeout once it starts', () => {
    const { dispatch, dispatched, controller } = setup()
    const c = controller()

    dispatch({})
    vi.advanceTimersByTime(100)
    dispatched[0].onRequestStart!(c as DispatchController, {})
    expect(c.abort).toHaveBeenCalledWith(expect.any(RequestTimeoutError))
  })

  it.each([
    { method: 'onResponseStart', args: [200, {}, 'OK'] },
    { method: 'onRequestUpgrade', args: [101, {}, null] },
    { method: 'onResponseError', args: [new Error('failed')] },
  ] as const)('stops at $method', ({ method, args }) => {
    const { dispatch, dispatched, controller } = setup()
    const handler = { [method]: vi.fn() }
    const c = controller()

    dispatch(handler)
    dispatched[0].onRequestStart!(c as DispatchController, {})
    ;(dispatched[0][method] as (...a: unknown[]) => void)(c, ...args)
    expect(handler[method]).toHaveBeenCalledWith(c, ...args)

    vi.advanceTimersByTime(1000)
    expect(c.abort).not.toHaveBeenCalled()
  })

  it('stops when the dispatch throws', () => {
    const { dispatch } = setup(() => {
      throw new Error('dispatch failed')
    })

    expect(() => dispatch({})).toThrow('dispatch failed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('calls the wrapped handler with itself as this', () => {
    const { dispatch, dispatched, controller } = setup()
    const handler = {
      self: undefined as unknown,
      onResponseStart(this: { self: unknown }) {
        this.self = this
      },
    }
    dispatch(handler)
    dispatched[0].onResponseStart!(
      controller() as DispatchController,
      200,
      {},
      'OK',
    )
    expect(handler.self).toBe(handler)
  })
})
