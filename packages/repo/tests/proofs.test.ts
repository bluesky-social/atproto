import { describe, expect, test } from 'vitest'
import { TID } from '@atproto/common-web'
import * as crypto from '@atproto/crypto'
import { cidForLex } from '@atproto/lex-cbor'
import type { NsidString } from '@atproto/syntax'
import {
  type RecordCidClaim,
  type RecordPath,
  Repo,
  type RepoContents,
} from '../src/index.js'
import { MemoryBlockstore } from '../src/storage/index.js'
import * as sync from '../src/sync/index.js'
import * as util from './_util.js'

const repoDid = 'did:example:test'

const contentsToClaims = async (
  contents: RepoContents,
): Promise<RecordCidClaim[]> => {
  const claims: RecordCidClaim[] = []
  for (const coll of Object.keys(contents) as NsidString[]) {
    for (const rkey of Object.keys(contents[coll])) {
      claims.push({
        collection: coll,
        rkey: rkey,
        cid: await cidForLex(contents[coll][rkey]),
      })
    }
  }
  return claims
}

const it = test
  .extend('keypair', { scope: 'file' }, () => crypto.Secp256k1Keypair.create())
  // The repo the proofs are read from
  .extend('provider', { scope: 'file' }, async ({ keypair }) => {
    const storage = new MemoryBlockstore()
    const created = await Repo.create(storage, repoDid, keypair)
    const { repo, data } = await util.fillRepo(created, keypair, 5)
    return { storage, repo, data }
  })
  .extend(
    'getProofs',
    { scope: 'file' },
    ({ provider: { storage, repo } }) =>
      (claims: RecordPath[]) =>
        util.toBuffer(sync.getRecords(storage, repo.cid, claims)),
  )
  .extend(
    'doVerify',
    { scope: 'file' },
    ({ keypair }) =>
      (proofs: Uint8Array, claims: RecordCidClaim[]) =>
        sync.verifyProofs(proofs, claims, repoDid, keypair.did()),
  )

describe('Repo Proofs', () => {
  it('verifies valid records', async ({
    provider: { data },
    getProofs,
    doVerify,
  }) => {
    const claims = await contentsToClaims(data)
    const proofs = await getProofs(claims)
    const results = await doVerify(proofs, claims)
    expect(results.verified.length).toBeGreaterThan(0)
    expect(results.verified).toEqual(claims)
    expect(results.unverified.length).toBe(0)
  })

  it('verifies record nonexistence', async ({ getProofs, doVerify }) => {
    const claims: RecordCidClaim[] = [
      {
        collection: util.testCollections[0],
        rkey: TID.nextStr(), // does not exist
        cid: null,
      },
    ]
    const proofs = await getProofs(claims)
    const results = await doVerify(proofs, claims)
    expect(results.verified.length).toBeGreaterThan(0)
    expect(results.verified).toEqual(claims)
    expect(results.unverified.length).toBe(0)
  })

  it('does not verify a record that doesnt exist', async ({
    provider: { data },
    getProofs,
    doVerify,
  }) => {
    const realClaims = await contentsToClaims(data)
    const claims: RecordCidClaim[] = [
      {
        ...realClaims[0],
        rkey: TID.nextStr(),
      },
    ]
    const proofs = await getProofs(claims)
    const results = await doVerify(proofs, claims)
    expect(results.verified.length).toBe(0)
    expect(results.unverified.length).toBeGreaterThan(0)
    expect(results.unverified).toEqual(claims)
  })

  it('does not verify an invalid record at a real path', async ({
    provider: { data },
    getProofs,
    doVerify,
  }) => {
    const realClaims = await contentsToClaims(data)
    const claims: RecordCidClaim[] = [
      {
        ...realClaims[0],
        cid: await util.randomCid(),
      },
    ]
    const proofs = await getProofs(claims)
    const results = await doVerify(proofs, claims)
    expect(results.verified.length).toBe(0)
    expect(results.unverified.length).toBeGreaterThan(0)
    expect(results.unverified).toEqual(claims)
  })

  it('does not verify a delete where the record does exist', async ({
    provider: { data },
    getProofs,
    doVerify,
  }) => {
    const realClaims = await contentsToClaims(data)
    const claims: RecordCidClaim[] = [
      {
        collection: realClaims[0].collection,
        rkey: realClaims[0].rkey,
        cid: null,
      },
    ]
    const proofs = await getProofs(claims)
    const results = await doVerify(proofs, claims)
    expect(results.verified.length).toBe(0)
    expect(results.unverified.length).toBeGreaterThan(0)
    expect(results.unverified).toEqual(claims)
  })

  it('can determine record proofs from car file', async ({
    keypair,
    provider: { data },
    getProofs,
  }) => {
    const possible = await contentsToClaims(data)
    const claims = [
      //random sampling of records
      possible[0],
      possible[4],
      possible[5],
      possible[8],
    ]
    const proofs = await getProofs(claims)
    const records = await sync.verifyRecords(proofs, repoDid, keypair.did())
    for (const record of records) {
      const foundClaim = claims.find(
        (claim) =>
          claim.collection === record.collection && claim.rkey === record.rkey,
      )
      if (!foundClaim) {
        throw new Error('Could not find record for claim')
      }
      expect(foundClaim.cid).toEqual(
        await cidForLex(data[record.collection][record.rkey]),
      )
    }
  })

  it('verifyProofs throws on a bad signature', async ({
    keypair,
    provider: { storage, repo, data },
  }) => {
    const badRepo = await util.addBadCommit(repo, keypair)
    const claims = await contentsToClaims(data)
    const proofs = await util.toBuffer(
      sync.getRecords(storage, badRepo.cid, claims),
    )
    const fn = sync.verifyProofs(proofs, claims, repoDid, keypair.did())
    await expect(fn).rejects.toThrow(sync.RepoVerificationError)
  })
})
