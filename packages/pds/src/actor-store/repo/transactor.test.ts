import { expect, it, vi } from 'vitest'
import type { Keypair } from '@atproto/crypto'
import type { BlobStore } from '@atproto/repo'
import type { BackgroundQueue } from '../../background.js'
import { events } from '../../events.js'
import type { CommitDataWithOps, PreparedWrite } from '../../repo/types.js'
import { ACTOR_DID, createSpaceTestDb } from '../space/_test-db.test.js'
import { RepoTransactor } from './transactor.js'

it('counts global ops only when the enclosing transaction commits', async () => {
  await using h = await createSpaceTestDb()
  using report = vi.spyOn(events, 'repoOpsWritten')
  const commit = {
    relevantBlocks: { byteSize: 0 },
    rev: 'rev',
  } as unknown as CommitDataWithOps
  const write = async (fail: boolean) =>
    h.db.transaction(async (db) => {
      const repo = new RepoTransactor(
        db,
        {} as BlobStore,
        ACTOR_DID,
        {} as Keypair,
        {} as BackgroundQueue,
      )
      using format = vi.spyOn(repo, 'formatCommit').mockResolvedValue(commit)
      using apply = vi
        .spyOn(repo.storage, 'applyCommit')
        .mockResolvedValue(undefined)
      using index = vi.spyOn(repo, 'indexWrites').mockResolvedValue(undefined)
      using blobs = vi
        .spyOn(repo.blob, 'processWriteBlobs')
        .mockResolvedValue(undefined)
      await repo.processWrites([{}, {}] as PreparedWrite[])
      expect(format).toHaveBeenCalledOnce()
      expect(apply).toHaveBeenCalledOnce()
      expect(index).toHaveBeenCalledOnce()
      expect(blobs).toHaveBeenCalledOnce()
      expect(report).not.toHaveBeenCalled()
      if (fail) throw new Error('rollback')
    })
  await expect(write(true)).rejects.toThrow('rollback')
  expect(report).not.toHaveBeenCalled()
  await write(false)
  expect(report.mock.calls).toEqual([['global', 2]])
})
