import { describe, expect, it } from 'vitest'
import { hasAsciiUpperCase } from './strings.js'

describe(hasAsciiUpperCase, () => {
  it.each([
    ['com.example.foo', 0, undefined, false],
    ['Com.example.foo', 0, undefined, true],
    ['com.example.fooBar', 0, 12, false],
    ['com.example.fooBar', 0, 18, true],
    ['/xrpc/Com.example', 6, 7, true],
    ['/XRPC/com.example', 6, 17, false],
    ['', 0, undefined, false],
  ])('%s [%i, %s) → %s', (value, start, end, expected) => {
    expect(hasAsciiUpperCase(value, start, end)).toBe(expected)
  })
})
