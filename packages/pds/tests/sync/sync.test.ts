import { assert, describe, expect } from 'vitest'
import { TID } from '@atproto/common'
import { randomStr } from '@atproto/crypto'
import type { SeedClient } from '@atproto/dev-env'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import { isNsidString, isRecordKeyString } from '@atproto/lex'
import { cidForLex } from '@atproto/lex-cbor'
import type { Cid } from '@atproto/lex-data'
import * as repo from '@atproto/repo'
import { MemoryBlockstore } from '@atproto/repo'
import type { AtUri, DidString, NsidString } from '@atproto/syntax'
import { com } from '../../src/lexicons.js'

const it = seedTest(async (sc) => {
  await sc.createAccount('alice', {
    email: 'alice@test.com',
    handle: 'alice.test',
    password: 'alice-pass',
  })
}, noAppViewTest)
  .extend('signingKey', { scope: 'file' }, ({ network, sc }) =>
    network.pds.ctx.actorStore.keypair(sc.dids.alice),
  )
  // The latest commit synced, which each test hands to the next.
  .extend('head', { scope: 'file' }, () => ({
    currRoot: undefined as Cid | undefined,
    currRev: undefined as string | undefined,
  }))

describe('repo sync', () => {
  const repoData: repo.RepoContents = {}
  const uris: AtUri[] = []
  const storage = new MemoryBlockstore()

  it('creates and syncs some records', async ({
    network,
    sc,
    signingKey,
    head,
  }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const ADD_COUNT = 10
    for (let i = 0; i < ADD_COUNT; i++) {
      const { obj, uri } = await makePost(sc, did)
      if (!repoData[uri.collection]) {
        repoData[uri.collection] = {}
      }
      repoData[uri.collection][uri.rkey] = obj
      uris.push(uri)
    }

    const carRes = await client.call(com.atproto.sync.getRepo, { did })
    const car = await repo.readCarWithRoot(carRes)
    const synced = await repo.verifyRepo(
      car.blocks,
      car.root,
      did,
      signingKey.did(),
    )
    await storage.applyCommit(synced.commit)
    expect(synced.creates.length).toBe(ADD_COUNT)
    const loaded = await repo.Repo.load(storage, car.root)
    const contents = await loaded.getContents()
    expect(contents).toEqual(repoData)

    head.currRoot = car.root
    head.currRev = loaded.commit.rev
  })

  it('syncs creates and deletes', async ({ network, sc, signingKey, head }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const ADD_COUNT = 10
    const DEL_COUNT = 4
    for (let i = 0; i < ADD_COUNT; i++) {
      const { obj, uri } = await makePost(sc, did)
      if (!repoData[uri.collection]) {
        repoData[uri.collection] = {}
      }
      repoData[uri.collection][uri.rkey] = obj
      uris.push(uri)
    }
    // delete two that are already sync & two that have not been
    for (let i = 0; i < DEL_COUNT; i++) {
      const uri = uris[i * 5]
      await sc.deletePost(did, uri)
      delete repoData[uri.collection][uri.rkey]
    }

    const carRes = await client.call(com.atproto.sync.getRepo, { did })
    const car = await repo.readCarWithRoot(carRes)
    const currRepo = await repo.Repo.load(storage, head.currRoot)
    const synced = await repo.verifyDiff(
      currRepo,
      car.blocks,
      car.root,
      did,
      signingKey.did(),
    )
    expect(synced.writes.length).toBe(ADD_COUNT) // -2 because of dels of new records, +2 because of dels of old records
    await storage.applyCommit(synced.commit)
    const loaded = await repo.Repo.load(storage, car.root)
    const contents = await loaded.getContents()
    expect(contents).toEqual(repoData)

    head.currRoot = car.root
    head.currRev = loaded.commit.rev
  })

  it('syncs repo status', async ({ network, sc, head }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const status = await client.call(com.atproto.sync.getRepoStatus, { did })
    expect(status).toEqual({
      did,
      active: true,
      rev: head.currRev,
    })
  })

  it('syncs latest repo commit', async ({ network, sc, head }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const commit = await client.call(com.atproto.sync.getLatestCommit, { did })
    expect(commit.cid).toEqual(head.currRoot?.toString())
  })

  it('syncs `since` a given rev', async ({ network, sc, signingKey, head }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const repoBefore = await repo.Repo.load(storage, head.currRoot)

    // add a post
    const { obj, uri } = await makePost(sc, did)
    if (!repoData[uri.collection]) {
      repoData[uri.collection] = {}
    }
    repoData[uri.collection][uri.rkey] = obj
    uris.push(uri)

    const carRes = await client.call(com.atproto.sync.getRepo, {
      did,
      since: repoBefore.commit.rev,
    })
    const car = await repo.readCarWithRoot(carRes)
    expect(car.blocks.size).toBeLessThan(10) // should only contain new blocks
    const synced = await repo.verifyDiff(
      repoBefore,
      car.blocks,
      car.root,
      did,
      signingKey.did(),
    )
    expect(synced.writes.length).toBe(1)
    await storage.applyCommit(synced.commit)
    const loaded = await repo.Repo.load(storage, car.root)
    const contents = await loaded.getContents()
    expect(contents).toEqual(repoData)

    head.currRoot = car.root
  })

  it('sync a record proof', async ({ network, sc, signingKey }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const collection = Object.keys(repoData)[0] as NsidString
    const rkey = Object.keys(repoData[collection])[0]
    const car = await client.call(com.atproto.sync.getRecord, {
      did,
      collection,
      rkey,
    })
    const records = await repo.verifyRecords(
      new Uint8Array(car),
      did,
      signingKey.did(),
    )
    const claim = {
      collection,
      rkey,
      cid: await cidForLex(repoData[collection][rkey]),
    }
    expect(records.length).toBe(1)
    expect(await cidForLex(records[0].record)).toEqual(claim.cid)
    const result = await repo.verifyProofs(
      new Uint8Array(car),
      [claim],
      did,
      signingKey.did(),
    )
    expect(result.verified.length).toBe(1)
    expect(result.unverified.length).toBe(0)
  })

  it('sync a proof of non-existence', async ({ network, sc, signingKey }) => {
    const client = network.pds.getClient()
    const did = sc.dids.alice
    const collection = Object.keys(repoData)[0]
    assert(isNsidString(collection))
    const rkey = TID.nextStr() // rkey that doesn't exist
    const car = await client.call(com.atproto.sync.getRecord, {
      did,
      collection,
      rkey,
    })
    const claim = {
      collection,
      rkey,
      cid: null,
    }
    const result = await repo.verifyProofs(
      new Uint8Array(car),
      [claim],
      did,
      signingKey.did(),
    )
    expect(result.verified.length).toBe(1)
    expect(result.unverified.length).toBe(0)
  })

  describe('repo takedown', () => {
    it.beforeAll(async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const setTakedown = (applied: boolean) =>
        client.call(
          com.atproto.admin.updateSubjectStatus,
          {
            subject: {
              $type: 'com.atproto.admin.defs#repoRef',
              did,
            },
            takedown: { applied },
          },
          {
            headers: network.pds.adminAuthHeaders(),
          },
        )
      await setTakedown(true)
      return () => setTakedown(false)
    })

    it('returns takendown status', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const res = await client.call(com.atproto.sync.getRepoStatus, { did })
      expect(res).toEqual({
        did,
        active: false,
        status: 'takendown',
      })
    })

    it('lists as takendown in listRepos', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const res = await client.call(com.atproto.sync.listRepos)
      const found = res.repos.find((r) => r.did === did)
      expect(found?.active).toBe(false)
      expect(found?.status).toBe('takendown')
    })

    it('does not sync repo unauthed', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const tryGetRepo = client.call(com.atproto.sync.getRepo, { did })
      await expect(tryGetRepo).rejects.toThrow(/Repo has been takendown/)
    })

    it('syncs repo to owner or admin', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const tryGetRepoOwner = client.call(
        com.atproto.sync.getRepo,
        { did },
        { headers: sc.getHeaders(did) },
      )
      await expect(tryGetRepoOwner).resolves.toBeDefined()
      const tryGetRepoAdmin = client.call(
        com.atproto.sync.getRepo,
        { did },
        { headers: network.pds.adminAuthHeaders() },
      )
      await expect(tryGetRepoAdmin).resolves.toBeDefined()
    })

    it('does not sync latest commit unauthed', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const tryGetLatest = client.call(com.atproto.sync.getLatestCommit, {
        did,
      })
      await expect(tryGetLatest).rejects.toThrow(/Repo has been takendown/)
    })

    it('does not sync a record proof unauthed', async ({ network, sc }) => {
      const client = network.pds.getClient()
      const did = sc.dids.alice
      const collection = Object.keys(repoData)[0]
      assert(isNsidString(collection))
      const rkey = Object.keys(repoData[collection])[0]
      assert(isRecordKeyString(rkey))
      const tryGetRecord = client.call(com.atproto.sync.getRecord, {
        did,
        collection,
        rkey,
      })
      await expect(tryGetRecord).rejects.toThrow(/Repo has been takendown/)
    })
  })
})

const makePost = async (sc: SeedClient, did: DidString) => {
  const res = await sc.post(did, randomStr(32, 'base32'))
  const uri = res.ref.uri
  const data = await sc.client.call(com.atproto.repo.getRecord, {
    repo: did as DidString,
    collection: uri.collection as NsidString,
    rkey: uri.rkey,
  })
  return {
    uri,
    obj: data.value,
  }
}
