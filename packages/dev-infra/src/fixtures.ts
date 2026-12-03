import {
  createDatabase,
  databasePrefix,
  databaseUrl,
  dropDatabase,
  query,
} from './database.ts'

/**
 * A vitest fixture function, as `test.extend(name, options, fixture)` takes it.
 * Vitest reads which fixtures one depends on from the destructuring of its
 * first parameter. (Declared here, as vitest doesn't export it.)
 */
export type Fixture<T, Context = object> = (
  context: Context,
  api: { onCleanup: (cleanup: () => void | Promise<void>) => void },
) => Promise<T>

// @NOTE Every test.extend() chain has worker fixtures of its own (a file's own
// chain too), and a project that isolates its files evaluates this module for
// each of them: a worker's templates are shared through the global object.
const SHARED = Symbol.for('@atproto/dev-infra/fixtures')
type Template = { name: Promise<string>; users: number }
const templates: Map<string, Template> = ((
  globalThis as { [SHARED]?: Map<string, Template> }
)[SHARED] ??= new Map())

/**
 * A worker fixture: the name of a database created once per worker for `key`
 * and set up by `init`, which gets its URL. `init` must close its connections:
 * a database with connections can't be copied. Never connect to it either. It
 * is dropped once the last chain of the worker using it is done.
 *
 * @example
 * test.extend('dbTemplate', { scope: 'worker' }, dbTemplateFixture('network', migrateNetwork))
 */
export function dbTemplateFixture(
  key: string,
  init: (dbUrl: string) => Promise<void>,
): Fixture<string> {
  if (!/^[a-z0-9_]+$/.test(key)) {
    throw new TypeError(`Invalid template key: ${key}`)
  }
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  return async ({}, { onCleanup }) => {
    let template = templates.get(key)
    if (!template) {
      template = { name: createTemplate(key, init), users: 0 }
      templates.set(key, template)
    }
    const name = await template.name
    template.users++
    onCleanup(async () => {
      if (--template.users > 0) return
      templates.delete(key)
      await dropDatabase(name)
    })
    return name
  }
}

/** A file fixture: the URL of a copy of `dbTemplate`, dropped on cleanup. */
export const dbFromTemplateFixture: Fixture<
  string,
  { dbTemplate: string }
> = async ({ dbTemplate }, { onCleanup }) => {
  const name = await createDatabase(dbTemplate)
  onCleanup(() => dropDatabase(name))
  return databaseUrl(name)
}

/**
 * A file fixture: a function returning the URL of a new copy of `dbTemplate`,
 * for files that need several databases. Each copy is dropped on cleanup.
 */
export const dbCopiesFixture: Fixture<
  () => Promise<string>,
  { dbTemplate: string }
> = async ({ dbTemplate }, { onCleanup }) => {
  const names: string[] = []
  onCleanup(async () => {
    for (const name of names.reverse()) await dropDatabase(name)
  })
  return async () => {
    const name = await createDatabase(dbTemplate)
    names.push(name)
    return databaseUrl(name)
  }
}

/**
 * A file fixture: the URL of an empty database, dropped on cleanup. For
 * services that migrate what they need themselves.
 */
export const emptyDbFixture: Fixture<string> =
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  async ({}, { onCleanup }) => {
    const name = await createDatabase()
    onCleanup(() => dropDatabase(name))
    return databaseUrl(name)
  }

async function createTemplate(
  key: string,
  init: (dbUrl: string) => Promise<void>,
): Promise<string> {
  const name = `${databasePrefix}_${key}_template`
  await query(`CREATE DATABASE "${name}"`)
  try {
    await init(databaseUrl(name))
  } catch (err) {
    await dropDatabase(name).catch(() => {})
    throw err
  }
  return name
}
