import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { assert, expect, it, vi } from 'vitest'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { events } from '../../../../events.js'
import getRepo from './getRepo.js'
import listRepoOps from './listRepoOps.js'

vi.mock('./util.js', () => ({
  assertSpaceRead: () => {},
  buildCommit: ({ state }: { state: unknown }) => state,
  commitMacHeaders: () => ({}),
  getSpaceMacRequest: async () => undefined,
  isSpaceUserOrAdmin: () => false,
  toSpaceRef: () => ({}),
}))
vi.mock('../sync/util.js', () => ({ assertRepoAvailability: async () => {} }))
vi.mock('@atproto/space', () => ({
  COMMIT_MAC_PROFILE: 'commit',
  async *writeRepoStar(_commit: unknown, records: AsyncIterable<unknown>) {
    for await (const _record of records) yield new Uint8Array([1])
  },
}))
vi.mock('../../../../actor-store/space/reader.js', () => ({
  SpaceReader: class {
    async getRepoState() {
      return {}
    }
    async *streamRecords() {
      yield {
        collection: 'com.example.record',
        rkey: 'a',
        value: new Uint8Array(),
      }
      yield {
        collection: 'com.example.record',
        rkey: 'b',
        value: new Uint8Array(),
      }
    }
  },
}))

type Handler = (input: unknown) => Promise<{ body: Readable }>
function handler(register: typeof getRepo, ctx: AppContext): Handler {
  let registered: Handler | undefined
  register(
    {
      add: (_schema: unknown, config: { handler: Handler }) => {
        registered = config.handler
      },
    } as unknown as Server,
    {
      ...ctx,
      authVerifier: { authorizationOrSpaceCredential: () => undefined },
    } as unknown as AppContext,
  )
  assert(registered)
  return registered
}
const input = {
  params: { space: 'space', repo: 'repo', limit: 2 },
  auth: {},
  req: {},
  res: {},
}

it('counts a full archive only after the stream completes', async () => {
  using report = vi.spyOn(events, 'spaceRepoSynced')
  const close = vi.fn()
  const run = handler(getRepo, {
    actorStore: { openDb: async () => ({ close }) },
  } as unknown as AppContext)
  const { body } = await run(input)
  expect(report).not.toHaveBeenCalled()
  for await (const _chunk of body) {
    /* drain */
  }
  expect(report.mock.calls).toEqual([['getRepo', 2]])
  expect(close).toHaveBeenCalled()
})

it('does not count an abandoned archive', async () => {
  using report = vi.spyOn(events, 'spaceRepoSynced')
  const close = vi.fn()
  const { body } = await handler(getRepo, {
    actorStore: { openDb: async () => ({ close }) },
  } as unknown as AppContext)(input)
  const closed = once(body, 'close')
  body.destroy()
  await closed
  expect(report).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('marks only the first ops page as starting a sync and excludes missing repos', async () => {
  using report = vi.spyOn(events, 'spaceRepoSynced')
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      ops: [
        { rev: 'rev', idx: 0 },
        { rev: 'rev', idx: 1 },
      ],
      commit: {},
    })
    .mockResolvedValueOnce({ ops: [{ rev: 'rev', idx: 2 }], commit: {} })
    .mockResolvedValueOnce({ ops: [], commit: {} })
    .mockResolvedValueOnce({ ops: [], commit: {} })
    .mockResolvedValueOnce({ ops: [], commit: null })
  const run = handler(listRepoOps, {
    actorStore: { read },
  } as unknown as AppContext)
  await run(input)
  const continuation = {
    ...input,
    params: { ...input.params, cursor: 'rev/1' },
  }
  await run(continuation)
  await run(continuation)
  await run(input)
  await expect(run(input)).rejects.toThrow('Could not find repo')
  expect(report.mock.calls).toEqual([
    ['listRepoOps', 2, true],
    ['listRepoOps', 1, false],
    ['listRepoOps', 0, false],
    ['listRepoOps', 0, true],
  ])
})
