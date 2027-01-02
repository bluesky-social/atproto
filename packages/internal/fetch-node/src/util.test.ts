import { describe, expect, it } from 'vitest'
import { compareVersions, parseVersion } from './util.js'

describe(parseVersion, () => {
  it('should parse valid version strings', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('0.0.1')).toEqual([0, 0, 1])
    expect(parseVersion('10.20.30')).toEqual([10, 20, 30])
  })

  it('should return undefined for invalid version strings', () => {
    expect(parseVersion('1.2')).toBeUndefined()
    expect(parseVersion('1.2.3.4')).toBeUndefined()
    expect(parseVersion('abc')).toBeUndefined()
  })

  it('should return undefined for empty or undefined input', () => {
    expect(parseVersion('')).toBeUndefined()
    expect(parseVersion(undefined)).toBeUndefined()
  })
})

describe(compareVersions, () => {
  it('should return 0 for equal versions', () => {
    expect(compareVersions([1, 2, 3], [1, 2, 3])).toBe(0)
  })

  it('should return -1 for a < b', () => {
    expect(compareVersions([1, 2, 3], [1, 2, 4])).toBe(-1)
    expect(compareVersions([1, 2, 3], [1, 3, 0])).toBe(-1)
    expect(compareVersions([1, 2, 3], [2, 0, 0])).toBe(-1)
  })

  it('should return 1 for a > b', () => {
    expect(compareVersions([1, 2, 4], [1, 2, 3])).toBe(1)
    expect(compareVersions([1, 3, 0], [1, 2, 3])).toBe(1)
    expect(compareVersions([2, 0, 0], [1, 2, 3])).toBe(1)
  })
})
