import { describe, expect, expectTypeOf, it } from 'vitest'
import type { LexXrpcQuery } from '@atproto/lexicon'
import { constructMethodCallUrl } from './util.js'

describe(constructMethodCallUrl, () => {
  const schema: LexXrpcQuery = {
    type: 'query',
    parameters: {
      type: 'params',
      properties: { limit: { type: 'integer' } },
    },
  }

  it('returns a path', () => {
    expectTypeOf(
      constructMethodCallUrl,
    ).returns.toEqualTypeOf<`/xrpc/${string}`>()

    expect(constructMethodCallUrl('io.example.test', schema)).toBe(
      '/xrpc/io.example.test',
    )
    expect(constructMethodCallUrl('io.example.test', schema, {})).toBe(
      '/xrpc/io.example.test',
    )
    expect(
      constructMethodCallUrl('io.example.test', schema, { limit: 10 }),
    ).toBe('/xrpc/io.example.test?limit=10')
  })
})
