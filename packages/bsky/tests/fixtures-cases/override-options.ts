import { expect } from 'vitest'
import { networkTest as test } from '../_fixtures.js'

// eslint-disable-next-line no-restricted-syntax -- What fixtures.test.ts checks.
test.override('networkOptions', { bsky: { draftsLimit: 2 } })

test('overridden options', ({ network }) => {
  expect(network.bsky.ctx.cfg.draftsLimit).toBe(2)
})
