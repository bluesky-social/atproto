import { isAbsolute, parse } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  InstrumentationNodeModuleDefinition,
  InstrumentationNodeModuleFile,
} from '@opentelemetry/instrumentation'

/**
 * A module definition (for an `InstrumentationBase`'s `init()`) targeting a
 * single file by its absolute path, e.g. a file of the application itself
 * rather than a package it depends on.
 *
 * @example
 * ```ts
 * createFileModuleDefinition(
 *   new URL('./foo.js', import.meta.url),
 *   (moduleExports) => { ... return moduleExports },
 *   (moduleExports) => { ... },
 * )
 * ```
 *
 * @note Both module hooks (require-in-the-middle, and import-in-the-middle
 * through `InstrumentationBase`) report a module matched by its absolute path
 * as the file named after it (without extension) in its directory. So the
 * patch has to be a file's, named that way. As the directory has no
 * package.json (whose version a module definition checks), the file supports
 * any version.
 *
 * @note Calls between functions of the file itself are not instrumented: an
 * ESM module calls its own functions directly, not through its exports.
 */
export function createFileModuleDefinition<T>(
  file: string | URL,
  patch: (moduleExports: T) => T,
  unpatch: (moduleExports?: T) => void,
): InstrumentationNodeModuleDefinition {
  const path = file instanceof URL ? fileURLToPath(file) : file
  if (!isAbsolute(path)) {
    throw new TypeError(`Expected an absolute path, got "${path}"`)
  }

  return new InstrumentationNodeModuleDefinition(
    path,
    ['*'],
    undefined,
    undefined,
    [
      new InstrumentationNodeModuleFile(
        parse(path).name,
        ['*'],
        patch,
        unpatch,
      ),
    ],
  )
}
