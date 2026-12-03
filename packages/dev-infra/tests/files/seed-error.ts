import { describe, expect } from 'vitest'
import { seedTest } from '../../src/fixtures.ts'

let seeds = 0
const it = seedTest(async () => {
  throw new Error(`seed ${++seeds} failed`)
})

describe('first used by tests', () => {
  it('first', ({ sc }) => {
    expect(sc).toBeDefined()
  })

  it('second', ({ sc }) => {
    expect(sc).toBeDefined()
  })

  it('without the seed', ({ network }) => {
    expect(network).toBeDefined()
  })
})

describe('first used by beforeAll', () => {
  it.beforeAll(({ sc }) => {
    expect(sc).toBeDefined()
  })

  it('skipped', () => {})
})
