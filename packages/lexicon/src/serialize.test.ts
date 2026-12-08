import { expect, test } from 'vitest'
import { ipldToLex, lexToIpld, lexToJson, stringifyLex } from './serialize.js'

// The legacy helpers used to return a top-level undefined value as-is (like
// JSON.stringify(undefined) does), and callers rely on it.
test.each([
  { note: 'lexToIpld', fn: lexToIpld },
  { note: 'ipldToLex', fn: ipldToLex },
  { note: 'lexToJson', fn: lexToJson },
  { note: 'stringifyLex', fn: stringifyLex },
])('$note returns undefined for an undefined value', ({ fn }) => {
  expect(fn(undefined)).toBeUndefined()
})
