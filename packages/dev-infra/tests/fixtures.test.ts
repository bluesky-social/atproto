import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { describe, expect, it } from 'vitest'
import {
  BaseSequencer,
  type Reporter,
  type TestSpecification,
  startVitest,
} from 'vitest/node'
import { DB_PREFIX_ENV } from '../src/dev-infra.ts'

// The fixtures' behavior across the files of a worker, checked by running the
// files of ./files in a vitest of their own: in one worker that keeps its
// modules from one file to the next (isolate: false, as the integration
// projects do), in the given order.

describe('networkOptions', () => {
  it('extended at the top level of a file, applies to that file only', async () => {
    await expect(
      runInOneWorker(['extend-options.ts', 'default-options.ts']),
    ).resolves.toEqual({
      'extend-options.ts > extended options': 'passed',
      'default-options.ts > default options': 'passed',
    })
  })

  // Why the README says never to override a file fixture.
  it('overridden at the top level of a file, also applies to the later files of the worker', async () => {
    await expect(
      runInOneWorker(['override-options.ts', 'default-options.ts']),
    ).resolves.toEqual({
      'override-options.ts > overridden options': 'passed',
      'default-options.ts > default options': expect.stringMatching(
        /^failed: expected \{ bsky: \{ draftsLimit: 2 \} \} to deeply equal \{\}/,
      ),
    })
  })
})

describe('noAppViewTest', () => {
  it('seeds a network without an appview, with the options of the file', async () => {
    await expect(runInOneWorker(['no-app-view.ts'])).resolves.toEqual({
      'no-app-view.ts > seeded network without an appview': 'passed',
    })
  })
})

describe('a seed that throws', () => {
  it('fails what uses it with its first error, and drops the databases', async () => {
    const prefix = `${process.env[DB_PREFIX_ENV] ?? 'devinfra'}_fixtures`
    await expect(runInOneWorker(['seed-error.ts'], prefix)).resolves.toEqual({
      'seed-error.ts > first used by tests > first': 'failed: seed 1 failed',
      'seed-error.ts > first used by tests > second': 'failed: seed 1 failed',
      'seed-error.ts > first used by tests > without the seed': 'passed',
      'seed-error.ts > first used by beforeAll': 'failed: seed 1 failed',
      'seed-error.ts > first used by beforeAll > skipped': 'skipped',
    })
    await expect(databases(prefix)).resolves.toEqual([])
  })
})

/**
 * Runs `files`, from ./files and in this order, in one worker, with the
 * fixtures' databases named after `dbPrefix`. Resolves with the result of
 * each test, and of each suite that failed.
 */
async function runInOneWorker(
  files: string[],
  dbPrefix = process.env[DB_PREFIX_ENV],
): Promise<Record<string, string>> {
  const results: Record<string, string> = {}
  const record = (
    name: string,
    state: string,
    errors: readonly { message: string }[] = [],
  ) => {
    results[name] = [state, ...errors.map((error) => error.message)].join(': ')
  }
  const reporter: Reporter = {
    onTestCaseResult(testCase) {
      const result = testCase.result()
      record(
        `${basename(testCase.module.moduleId)} > ${testCase.fullName}`,
        result.state,
        result.errors,
      )
    },
    onTestSuiteResult(testSuite) {
      const errors = testSuite.errors()
      if (errors.length === 0) return
      record(
        `${basename(testSuite.module.moduleId)} > ${testSuite.fullName}`,
        testSuite.state(),
        errors,
      )
    },
  }
  class InOrder extends BaseSequencer {
    async sort(specs: TestSpecification[]): Promise<TestSpecification[]> {
      const rank = (spec: TestSpecification) =>
        files.indexOf(basename(spec.moduleId))
      return [...specs].sort((a, b) => rank(a) - rank(b))
    }
  }

  // The vitest below sets them, and its workers read the environment.
  const { exitCode } = process
  const previousPrefix = process.env[DB_PREFIX_ENV]
  if (dbPrefix !== undefined) process.env[DB_PREFIX_ENV] = dbPrefix
  try {
    await startVitest('test', [], {
      root: fileURLToPath(new URL('..', import.meta.url)),
      config: false,
      include: files.map((file) => `tests/files/${file}`),
      isolate: false,
      maxWorkers: 1,
      watch: false,
      silent: true,
      reporters: [reporter],
      sequence: { sequencer: InOrder },
      server: { deps: { external: [/\/packages\/.+\/dist\//] } },
      testTimeout: 60_000,
      hookTimeout: 60_000,
    })
  } finally {
    process.exitCode = exitCode
    if (previousPrefix === undefined) delete process.env[DB_PREFIX_ENV]
    else process.env[DB_PREFIX_ENV] = previousPrefix
  }
  return results
}

async function databases(prefix: string): Promise<string[]> {
  const client = new pg.Client({
    connectionString: process.env.DB_POSTGRES_URL,
  })
  await client.connect()
  try {
    const { rows } = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
      [`${prefix}_`],
    )
    return rows.map((row) => row.datname)
  } finally {
    await client.end()
  }
}
