import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, test } from 'vitest'

// jwk-node uses node:crypto only: its public types must not pull in the
// WebCrypto types that @types/node also declares.

const DIST = fileURLToPath(new URL('../dist/', import.meta.url))

const declarations = readdirSync(DIST, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.d.ts'))
  .sort()

describe('type declarations', () => {
  it('are built', () => {
    expect(declarations).toContain('index.d.ts')
  })

  test.each(declarations)('%s does not mention WebCrypto types', (file) => {
    const source = readFileSync(`${DIST}${file}`, 'utf8')
    expect(source).not.toMatch(/webcrypto|CryptoKey|SubtleCrypto/i)
  })
})
