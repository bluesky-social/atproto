import { test } from 'vitest'
import { createDatabase, databaseUrl, dropDatabase } from './database.ts'

/**
 * `dbUrl` (file): an empty postgres database of the file's own, dropped with
 * the file. For test files whose services migrate what they need themselves
 * (bsync's): unlike `@atproto/dev-infra/fixtures`, this loads no dev-env.
 */
export const databaseTest = test.extend(
  'dbUrl',
  { scope: 'file' },
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  async ({}, { onCleanup }) => {
    const name = await createDatabase()
    onCleanup(() => dropDatabase(name))
    return databaseUrl(name)
  },
)
