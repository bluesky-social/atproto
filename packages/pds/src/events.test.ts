import { beforeEach, describe, expect, it, test, vi } from 'vitest'
import { events } from './events.js'

const { add, record } = vi.hoisted(() => ({
  record: vi.fn<(name: string, value: number, attributes?: object) => void>(),
  add: vi.fn<(name: string, value: number, attributes?: object) => void>(),
}))

vi.mock('@opentelemetry/api', () => ({
  SeverityNumber: { INFO: 9 },
  ValueType: { INT: 1, DOUBLE: 2 },
  diag: { error: vi.fn() },
  logs: { getLogger: () => ({ emit: vi.fn() }) },
  metrics: {
    getMeter: () => ({
      createCounter: (name: string) => ({
        add: (value: number, attributes?: object) =>
          add(name, value, attributes),
      }),
      createUpDownCounter: (name: string) => ({
        add: (value: number, attributes?: object) =>
          add(name, value, attributes),
      }),
      createHistogram: (name: string) => ({
        record: (value: number, attributes?: object) =>
          record(name, value, attributes),
      }),
    }),
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('AppView request limit metrics', () => {
  it('records how long each granted request waited', () => {
    events.appViewRequestGranted({ waitMs: 0 })
    events.appViewRequestGranted({ waitMs: 412.5 })

    expect(record.mock.calls).toEqual([
      ['appview.request.limit.wait', 0, undefined],
      ['appview.request.limit.wait', 412.5, undefined],
    ])
  })

  it('counts rejected requests by reason', () => {
    events.appViewRequestRejected({ reason: 'queue_full' })
    events.appViewRequestRejected({ reason: 'queue_timeout' })

    expect(add.mock.calls).toEqual([
      ['appview.request.limit.rejected', 1, { reason: 'queue_full' }],
      ['appview.request.limit.rejected', 1, { reason: 'queue_timeout' }],
    ])
  })
})

describe('spaces migration metrics', () => {
  test.each([
    {
      note: 'migrated stores',
      report: () => events.spacesMigrationStoreMigrated(),
      name: 'spaces_migration.store_migrated',
    },
    {
      note: 'published KEM keys',
      report: () => events.spacesMigrationKemPublished(),
      name: 'spaces_migration.kem_published',
    },
  ])('counts $note', ({ report, name }) => {
    report()

    expect(add.mock.calls).toEqual([[name, 1, undefined]])
  })
})

describe('repo traffic metrics', () => {
  it('counts written ops separately for global and space repos', () => {
    events.repoOpsWritten('global', 3)
    events.repoOpsWritten('space', 2)
    expect(add.mock.calls).toEqual([
      ['repo.ops.written', 3, { kind: 'global' }],
      ['repo.ops.written', 2, { kind: 'space' }],
    ])
  })

  it('counts deliveries and commit ops, including empty commits', () => {
    events.subscribeReposEmitted('commit', 3)
    events.subscribeReposEmitted('identity')
    events.subscribeReposEmitted('commit', 0)
    expect(add.mock.calls).toEqual([
      ['subscribe_repos.events', 1, { type: 'commit' }],
      ['subscribe_repos.ops', 3, undefined],
      ['subscribe_repos.events', 1, { type: 'identity' }],
      ['subscribe_repos.events', 1, { type: 'commit' }],
      ['subscribe_repos.ops', 0, undefined],
    ])
  })

  it('tracks a subscriber until its registration is disposed', () => {
    {
      using _subscriber = events.subscribeReposSubscriber()
      expect(add.mock.calls).toEqual([
        ['subscribe_repos.subscribers', 1, undefined],
      ])
    }
    expect(add.mock.calls).toEqual([
      ['subscribe_repos.subscribers', 1, undefined],
      ['subscribe_repos.subscribers', -1, undefined],
    ])
  })

  it('counts syncs once and ops on every page by method', () => {
    events.spaceRepoSynced('listRepoOps', 7)
    events.spaceRepoSynced('listRepoOps', 2, false)
    events.spaceRepoSynced('listRepoOps', 0, false)
    events.spaceRepoSynced('listRepoOps', 0)
    events.spaceRepoSynced('getRepo', 4)
    expect(add.mock.calls).toEqual([
      ['space.repo.syncs', 1, { method: 'listRepoOps' }],
      ['space.repo.ops.synced', 7, { method: 'listRepoOps' }],
      ['space.repo.ops.synced', 2, { method: 'listRepoOps' }],
      ['space.repo.ops.synced', 0, { method: 'listRepoOps' }],
      ['space.repo.syncs', 1, { method: 'listRepoOps' }],
      ['space.repo.ops.synced', 0, { method: 'listRepoOps' }],
      ['space.repo.syncs', 1, { method: 'getRepo' }],
      ['space.repo.ops.synced', 4, { method: 'getRepo' }],
    ])
  })
})
