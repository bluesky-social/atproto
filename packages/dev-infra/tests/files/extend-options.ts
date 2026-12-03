import { expect } from 'vitest'
import { networkTest } from '../../src/fixtures.ts'

const test = networkTest.extend(
  'networkOptions',
  { scope: 'file' },
  { bsky: { draftsLimit: 1 } },
)

test('extended options', ({ network }) => {
  expect(network.bsky.ctx.cfg.draftsLimit).toBe(1)
})
