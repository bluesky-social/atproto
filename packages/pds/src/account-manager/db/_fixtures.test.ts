import { type AccountDb, getDb, getMigrator } from './index.js'

/**
 * A vitest fixture: an in-memory account store, migrated to the latest
 * schema, and closed on cleanup.
 *
 * @example
 * const it = test.extend('db', { scope: 'file' }, accountDbFixture)
 */
export async function accountDbFixture(
  {}: object,
  { onCleanup }: { onCleanup: (cleanup: () => Promise<void>) => void },
): Promise<AccountDb> {
  await using stack = new AsyncDisposableStack()
  const db = stack.use(getDb(':memory:'))
  await getMigrator(db).migrateToLatestOrThrow()
  const cleanup = stack.move()
  onCleanup(() => cleanup.disposeAsync())
  return db
}
