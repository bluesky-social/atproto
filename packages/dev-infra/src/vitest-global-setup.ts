import { type DevInfra, startDevInfra } from './dev-infra.ts'

const SHARED = Symbol.for('@atproto/dev-infra/vitest-global-setup')

type Shared = { infra: Promise<DevInfra>; projects: number }

/**
 * Vitest global setup providing dev-infra to a project's test files. List it
 * in every project whose tests need postgres or redis: vitest only runs it for
 * the projects that have test files to run, which share one dev-infra until
 * the last of them is torn down.
 */
export default async function setup(): Promise<() => void> {
  // Shared through the global object, as each project may load this module
  // separately.
  const global = globalThis as { [SHARED]?: Shared }
  const shared = (global[SHARED] ??= { infra: startDevInfra(), projects: 0 })
  shared.projects++

  const infra = await shared.infra
  // The test workers start after every global setup, with this environment.
  Object.assign(process.env, infra.env)

  return () => {
    if (--shared.projects > 0) return
    delete global[SHARED]
    infra[Symbol.dispose]()
  }
}
