import { writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { defineConfig } from 'vitest/config'
import {
  BaseSequencer,
  type Reporter,
  type TestModule,
  type TestSpecification,
  type Vitest,
} from 'vitest/node'
import durations from './vitest.durations.json' with { type: 'json' }

// Every package's tests run in this single vitest process. A project named
// "integration" (the service packages' ./tests suites) needs postgres and
// redis, which its global setup starts: "pnpm test:integration" selects these
// projects, "pnpm test:unit" every other one, and "pnpm test" both.
//
// Projects that run together must agree on "maxWorkers" (and file
// parallelism), or vitest refuses to pool them: none sets it.

const recorded: Record<string, number | undefined> = durations
const known = Object.values(durations).sort((a, b) => a - b)
const median = known[Math.floor(known.length / 2)] ?? 1
// The recorded durations leave out each file's import and setup, which every
// file pays (an isolated one about a second). Without it, the many near-zero
// files would all go to the same shard.
const perFile = 1

/**
 * Shards by recorded duration rather than by file count, so that every shard
 * gets about the same amount of work. Durations (in seconds) come from a CI
 * run of "pnpm test:integration": refresh them with `node
 * scripts/update-test-durations.mjs <run-id>`. Files without a recorded
 * duration count as the median. The assignment only depends on the list of
 * files, so every shard computes the same one.
 */
class DurationSequencer extends BaseSequencer {
  path(spec: TestSpecification): string {
    return relative(this.ctx.config.root, spec.moduleId)
  }

  duration(spec: TestSpecification): number {
    return (recorded[this.path(spec)] ?? median) + perFile
  }

  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!
    const key = (spec: TestSpecification) =>
      `${this.path(spec)}\0${spec.project.name}`
    const sorted = [...files].sort(
      (a, b) =>
        this.duration(b) - this.duration(a) || (key(a) < key(b) ? -1 : 1),
    )
    // Longest first, each to the shard with the least work so far.
    const totals = new Array<number>(count).fill(0)
    const shards = Array.from(
      { length: count },
      () => [] as TestSpecification[],
    )
    for (const spec of sorted) {
      const i = totals.indexOf(Math.min(...totals))
      shards[i].push(spec)
      totals[i] += this.duration(spec)
    }
    return shards[index - 1]
  }

  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    // Keep vitest's project grouping (a worker only reuses its module graph for
    // files of the same project), and run the longest files first within each.
    return [...files].sort(
      (a, b) =>
        a.project.config.sequence.groupOrder -
          b.project.config.sequence.groupOrder ||
        (a.project.name === b.project.name
          ? 0
          : a.project.name < b.project.name
            ? -1
            : 1) ||
        Number(b.project.config.isolate) - Number(a.project.config.isolate) ||
        this.duration(b) - this.duration(a),
    )
  }
}

/**
 * Writes each file's duration (tests and hooks, as the default reporter prints
 * it) to the file named by VITEST_DURATIONS, in the format of
 * vitest.durations.json. CI uploads it from every shard.
 */
class DurationsReporter implements Reporter {
  #root = ''

  constructor(readonly file: string) {}

  onInit(vitest: Vitest) {
    this.#root = vitest.config.root
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>) {
    const entries = testModules.map((testModule) => [
      relative(this.#root, testModule.moduleId),
      Math.round(testModule.diagnostic().duration / 100) / 10,
    ])
    writeFileSync(
      this.file,
      `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`,
    )
  }
}

const durationsFile = process.env.VITEST_DURATIONS

export default defineConfig({
  test: {
    reporters: durationsFile
      ? ['default', new DurationsReporter(durationsFile)]
      : ['default'],
    sequence: { sequencer: DurationSequencer },
    // As in CI, a missing snapshot fails rather than being written (a test
    // that outlives its timeout writes its snapshots under a later test's
    // name): `vitest run --update=new` writes them.
    update: 'none',
    coverage: {
      provider: 'v8', // or 'istanbul'
      exclude: [
        '**/dist/**',
        '**/node_modules/**',
        '**/src/lexicons/**',
        '**/tests/**',
      ],
    },
    projects: [
      'packages/api',
      'packages/aws',
      'packages/bsky',
      'packages/bsync',
      'packages/car',
      'packages/common',
      'packages/common-web',
      'packages/crypto',
      'packages/dev-env',
      'packages/dev-infra',
      'packages/did',
      'packages/identity',
      'packages/internal/*',
      'packages/lex/*',
      'packages/lex-cli',
      'packages/lexicon',
      'packages/lexicon-resolver',
      'packages/oauth/*',
      'packages/ozone',
      'packages/pds',
      'packages/repo',
      'packages/space',
      'packages/star',
      'packages/sync',
      'packages/syntax',
      'packages/tap',
      'packages/ws-client',
      'packages/xrpc',
      'packages/xrpc-server',
    ],
  },
})
