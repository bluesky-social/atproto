import { expect } from 'vitest'
import { networkTest as test } from '../../src/fixtures.ts'

test('default options', ({ networkOptions }) => {
  expect(networkOptions).toEqual({})
})
