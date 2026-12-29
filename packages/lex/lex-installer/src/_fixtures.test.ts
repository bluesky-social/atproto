import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

/** Tests given `dir`, a temp directory of their own, removed once they end. */
export const tempDirTest = test.extend('dir', async ({}, { onCleanup }) => {
  const dir = await mkdtemp(join(tmpdir(), 'lex-installer-'))
  onCleanup(() => rm(dir, { recursive: true, force: true }))
  return dir
})
