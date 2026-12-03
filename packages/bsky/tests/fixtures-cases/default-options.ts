import { expect } from 'vitest'
import { networkTest as test } from '../_fixtures.js'

test('default options', ({ networkOptions }) => {
  expect(networkOptions).toEqual({})
})
