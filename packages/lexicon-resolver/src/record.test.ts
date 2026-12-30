import { describe, expect, test } from 'vitest'
import { encode } from '@atproto/lex-cbor'
import type { NsidString } from '@atproto/lex-schema'
import { StubPds } from './_stub-pds.test.js'
import { buildRecordResolver } from './record.js'

const COLLECTION: NsidString = 'com.example.post'

const it = test
  .extend('pds', () => new StubPds())
  .extend('alice', ({ pds }) => pds.createAccount('alice'))
  .extend('resolveRecord', ({ pds }) =>
    buildRecordResolver({
      rpc: { fetch: pds.fetch },
      idResolver: pds.idResolver,
    }),
  )
  .extend(
    'post',
    ({ pds, alice }) =>
      (rkey: string, text: string) =>
        pds.createRecord(alice, COLLECTION, rkey, { $type: COLLECTION, text }),
  )

describe(buildRecordResolver, () => {
  it('resolves record by AT-URI object.', async ({
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post1', 'post1')
    const result = await resolveRecord(created.uri)
    expect(result.commit.did).toEqual(alice.did)
    expect(result.cid.toString()).toEqual(created.cid.toString())
    expect(result.uri.toString()).toEqual(created.uri.toString())
    expect(result.record.text).toEqual('post1')
  })

  it('resolves record by AT-URI string.', async ({
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post2', 'post2')
    const result = await resolveRecord(created.uri.toString())
    expect(result.commit.did).toEqual(alice.did)
    expect(result.cid.toString()).toEqual(created.cid.toString())
    expect(result.uri.toString()).toEqual(created.uri.toString())
    expect(result.record.text).toEqual('post2')
  })

  it("does not resolve record that doesn't exist.", async ({
    alice,
    resolveRecord,
    post,
  }) => {
    await post('post1', 'post1')
    await expect(
      resolveRecord(`at://${alice.did}/${COLLECTION}/2222222222222`),
    ).rejects.toThrow('Record not found')
  })

  it('does not resolve record with bad commit signature.', async ({
    pds,
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post3', 'post3')
    const bob = await pds.createAccount('bob')
    // switch alice's key away from the one her repo is signed with
    pds.updateIdentity(alice.did, (data) => ({
      ...data,
      verificationMethods: { atproto: bob.keypair.did() },
    }))
    await expect(resolveRecord(created.uri)).rejects.toThrow(
      'Invalid signature on commit',
    )
  })

  it('does not resolve record with corrupted CAR block.', async ({
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post4', 'post4')
    await alice.storage.putBlock(created.cid, encode({}))
    await expect(resolveRecord(created.uri)).rejects.toThrow(
      'Malformed record proof',
    )
  })

  it('does not resolve record with missing signing key.', async ({
    pds,
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post5', 'post5')
    pds.updateIdentity(alice.did, (data) => ({
      ...data,
      verificationMethods: {
        not_atproto: data.verificationMethods.atproto,
      },
    }))
    await expect(resolveRecord(created.uri)).rejects.toThrow(
      'Incomplete DID identity data: missing signing key',
    )
  })

  it('does not resolve record with missing pds.', async ({
    pds,
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post6', 'post6')
    pds.updateIdentity(alice.did, (data) => ({
      ...data,
      services: { not_atproto_pds: data.services.atproto_pds },
    }))
    await expect(resolveRecord(created.uri)).rejects.toThrow(
      'Incomplete DID identity data: missing pds',
    )
  })

  it('re-resolves a cached DID document on forceRefresh.', async ({
    pds,
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post8', 'post8')
    await resolveRecord(created.uri)
    pds.updateIdentity(alice.did, (data) => ({
      ...data,
      services: { not_atproto_pds: data.services.atproto_pds },
    }))
    // the cached document still names the PDS
    const cached = await resolveRecord(created.uri)
    expect(cached.record.text).toEqual('post8')
    await expect(
      resolveRecord(created.uri, { forceRefresh: true }),
    ).rejects.toThrow('Incomplete DID identity data: missing pds')
  })

  it('resolves record despite missing at:// handle.', async ({
    pds,
    alice,
    resolveRecord,
    post,
  }) => {
    const created = await post('post7', 'post7')
    pds.updateIdentity(alice.did, (data) => ({
      ...data,
      alsoKnownAs: data.alsoKnownAs.map((aka) =>
        aka.replace('at://', 'notat://'),
      ),
    }))
    const result = await resolveRecord(created.uri.toString())
    expect(result.commit.did).toEqual(alice.did)
    expect(result.cid.toString()).toEqual(created.cid.toString())
    expect(result.uri.toString()).toEqual(created.uri.toString())
    expect(result.record.text).toEqual('post7')
  })
})
