import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { startOtlpCollector } from './_otlp-collector.js'

function fixturePath(name: string) {
  return fileURLToPath(new URL(`./_fixtures/${name}`, import.meta.url))
}

// Guards createFileModuleDefinition(): an instrumentation of a file, by its
// absolute path, applies to the ESM imports of that file. That requires
// setup() to include the file in the loader hook, and the module hooks to
// match the file the way createFileModuleDefinition() expects.
//
// @NOTE This needs a separate process (see better-sqlite3.test.ts). The
// telemetry fixture loads this package from "./dist": build it first.
it('instruments the ESM imports of a file by its absolute path', async () => {
  await using collector = await startOtlpCollector()
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OTEL_')),
  )

  const child = spawn(
    process.execPath,
    [
      '--import',
      fixturePath('file-module-telemetry.mjs'),
      fixturePath('file-module-app.mjs'),
    ],
    { env: { ...env, ...collector.env }, stdio: 'inherit' },
  )
  const [code] = await once(child, 'exit')

  expect(code).toBe(0)
})
