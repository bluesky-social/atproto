import { expect } from 'vitest'
import { noAppViewTest, seedTest } from '../../src/fixtures.ts'

const test = seedTest(async (sc) => {
  await sc.createAccount('alice', {
    handle: 'alice.test',
    email: 'alice@test.com',
    password: 'alice-pass',
  })
}, noAppViewTest).extend(
  'networkOptions',
  { scope: 'file' },
  { pds: { contactEmailAddress: 'admin@test.com' } },
)

test('seeded network without an appview', ({ network, sc }) => {
  expect(network).not.toHaveProperty('bsky')
  expect(network.pds.ctx.cfg.service.contactEmailAddress).toBe('admin@test.com')
  expect(sc.dids.alice).toMatch(/^did:plc:/)
})
