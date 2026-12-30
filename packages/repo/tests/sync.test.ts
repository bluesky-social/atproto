import { describe, expect, test } from 'vitest'
import * as crypto from '@atproto/crypto'
import {
  CidSet,
  Repo,
  type RepoContents,
  RepoVerificationError,
  getAndParseRecord,
  readCarStream,
  readCarWithRoot,
} from '../src/index.js'
import { MemoryBlockstore } from '../src/storage/index.js'
import * as sync from '../src/sync/index.js'
import * as util from './_util.js'

const repoDid = 'did:example:test'

const it = test
  .extend('keypair', { scope: 'file' }, () => crypto.Secp256k1Keypair.create())
  // The provider's repo: the tests that edit it advance `repo` and `data`.
  .extend('provider', { scope: 'file' }, async ({ keypair }) => {
    const storage = new MemoryBlockstore()
    const created = await Repo.create(storage, repoDid, keypair)
    const { repo, data } = await util.fillRepo(created, keypair, 20)
    return { storage, repo, data }
  })

describe('Repo Sync', () => {
  it('sync a full repo', async ({
    keypair,
    provider: { storage, repo, data },
  }) => {
    const carStream = sync.getFullRepo(storage, repo.cid)
    const car = await readCarWithRoot(carStream)
    const verified = await sync.verifyRepo(
      car.blocks,
      car.root,
      repoDid,
      keypair.did(),
    )
    const syncStorage = new MemoryBlockstore()
    await syncStorage.applyCommit(verified.commit)
    const loadedRepo = await Repo.load(syncStorage, car.root)
    const contents = await loadedRepo.getContents()
    expect(contents).toEqual(data)
    const contentsFromOps: RepoContents = {}
    for (const write of verified.creates) {
      contentsFromOps[write.collection] ??= {}
      const parsed = await getAndParseRecord(car.blocks, write.cid)
      contentsFromOps[write.collection][write.rkey] = parsed.record
    }
    expect(contentsFromOps).toEqual(data)
  })

  it('does not sync duplicate blocks', async ({
    provider: { storage, repo },
  }) => {
    const carStream = sync.getFullRepo(storage, repo.cid)
    await using reader = await readCarStream(carStream)
    const cids = new CidSet()
    for await (const { cid } of reader) {
      if (cids.has(cid)) {
        throw new Error(`duplicate block: :${cid.toString()}`)
      }
      cids.add(cid)
    }
  })

  it('syncs a repo that is behind', async ({ keypair, provider }) => {
    const { storage, repo, data } = provider
    // add more to providers's repo & have consumer catch up
    const edit = await util.formatEdit(repo, data, keypair, {
      adds: 10,
      updates: 10,
      deletes: 10,
    })
    const verified = await sync.verifyDiff(
      repo,
      edit.commit.newBlocks,
      edit.commit.cid,
      repoDid,
      keypair.did(),
    )
    await storage.applyCommit(verified.commit)
    provider.repo = await Repo.load(storage, verified.commit.cid)
    provider.data = edit.data
    const contents = await provider.repo.getContents()
    expect(contents).toEqual(edit.data)
  })

  it('throws on a bad signature', async ({
    keypair,
    provider: { storage, repo },
  }) => {
    const badRepo = await util.addBadCommit(repo, keypair)
    const carStream = sync.getFullRepo(storage, badRepo.cid)
    const car = await readCarWithRoot(carStream)
    await expect(
      sync.verifyRepo(car.blocks, car.root, repoDid, keypair.did()),
    ).rejects.toThrow(RepoVerificationError)
  })
})
