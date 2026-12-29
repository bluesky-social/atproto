import { describe, expectTypeOf, it } from 'vitest'
import type { FetchHandler, FetchHandlerObject } from './fetch-handler.js'

describe('FetchHandler', () => {
  it('only accepts a path', () => {
    expectTypeOf<FetchHandler>().parameter(0).toEqualTypeOf<`/${string}`>()
  })

  it('can be implemented by a handler accepting any URL', () => {
    expectTypeOf<
      (url: string, init: RequestInit) => Promise<Response>
    >().toExtend<FetchHandler>()
  })
})

describe('FetchHandlerObject', () => {
  it('only accepts a path', () => {
    expectTypeOf<FetchHandlerObject['fetchHandler']>()
      .parameter(0)
      .toEqualTypeOf<`/${string}`>()
  })

  it('can be implemented by an object accepting any URL', () => {
    expectTypeOf<{
      fetchHandler(url: string, init: RequestInit): Promise<Response>
    }>().toExtend<FetchHandlerObject>()
  })

  it('can be implemented by an object only accepting a path', () => {
    expectTypeOf<{
      fetchHandler(path: `/${string}`, init?: RequestInit): Promise<Response>
    }>().toExtend<FetchHandlerObject>()
  })
})
