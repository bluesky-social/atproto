import { expect } from 'vitest'
import { networkTest as test } from '../../src/fixtures.ts'

test.override('networkOptions', { bsky: { draftsLimit: 2 } })

test('overridden options', ({ network }) => {
  expect(network.bsky.ctx.cfg.draftsLimit).toBe(2)
})
