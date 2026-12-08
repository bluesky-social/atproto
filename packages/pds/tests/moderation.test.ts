import { assert, describe, expect, vi } from 'vitest'
import {
  type $Typed,
  ComAtprotoAdminDefs,
  ComAtprotoRepoStrongRef,
} from '@atproto/api'
import { assetPath } from '@atproto/dev-env'
import { BlobNotFoundError } from '@atproto/repo'
import { noAppViewTestWithSeed } from './_fixtures.js'
import basicSeed from './seeds/basic.js'

const it = noAppViewTestWithSeed(basicSeed).extend(
  'subjects',
  { scope: 'file' },
  ({ sc }) => {
    const repoSubject: $Typed<ComAtprotoAdminDefs.RepoRef> = {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.bob,
    }
    const post = sc.posts[sc.dids.carol][0]
    const recordSubject: $Typed<ComAtprotoRepoStrongRef.Main> = {
      $type: 'com.atproto.repo.strongRef',
      uri: post.ref.uriStr,
      cid: post.ref.cidStr,
    }
    const blobRef = post.images[1]
    const blobSubject: $Typed<ComAtprotoAdminDefs.RepoBlobRef> = {
      $type: 'com.atproto.admin.defs#repoBlobRef',
      did: sc.dids.carol,
      cid: blobRef.image.ref.toString(),
    }
    return { repoSubject, recordSubject, blobSubject, blobRef }
  },
)

describe('moderation', () => {
  it('skips invite history on open-registration account lookups', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const manager = network.pds.ctx.accountManager
    using single = vi.spyOn(manager, 'getAccountInvitesCodes')
    using bulk = vi.spyOn(manager, 'getAccountsInvitesCodes')
    using inviter = vi.spyOn(manager, 'getInvitedByForAccounts')
    const did = sc.dids.alice
    const headers = network.pds.adminAuthHeaders()
    const account = await agent.com.atproto.admin.getAccountInfo(
      { did },
      { headers },
    )
    const batch = await agent.com.atproto.admin.getAccountInfos(
      { dids: [did] },
      { headers },
    )
    expect(batch.data.infos).toEqual([account.data])
    expect(account.data.did).toBe(did)
    expect(account.data).not.toHaveProperty('invites')
    expect(account.data).not.toHaveProperty('invitedBy')
    expect(single).not.toHaveBeenCalled()
    expect(bulk).not.toHaveBeenCalled()
    expect(inviter).not.toHaveBeenCalled()
  })

  it('takes down accounts', async ({
    network,
    sc,
    subjects: { repoSubject },
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        did: repoSubject.did,
      },
      { headers: network.pds.adminAuthHeaders() },
    )
    assert(ComAtprotoAdminDefs.isRepoRef(res.data.subject))
    expect(res.data.subject.did).toEqual(sc.dids.bob)
    expect(res.data.takedown?.applied).toBe(true)
    expect(res.data.takedown?.ref).toBe('test-repo')
  })

  it('restores takendown accounts', async ({
    network,
    sc,
    subjects: { repoSubject },
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: false },
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        did: repoSubject.did,
      },
      { headers: network.pds.adminAuthHeaders() },
    )
    assert(ComAtprotoAdminDefs.isRepoRef(res.data.subject))
    expect(res.data.subject.did).toEqual(sc.dids.bob)
    expect(res.data.takedown?.applied).toBe(false)
    expect(res.data.takedown?.ref).toBeUndefined()
  })

  it('takes down records', async ({ network, subjects: { recordSubject } }) => {
    const agent = network.pds.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: recordSubject,
        takedown: { applied: true, ref: 'test-record' },
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        uri: recordSubject.uri,
      },
      { headers: network.pds.adminAuthHeaders() },
    )
    assert(ComAtprotoRepoStrongRef.isMain(res.data.subject))
    expect(res.data.subject.uri).toEqual(recordSubject.uri)
    expect(res.data.takedown?.applied).toBe(true)
    expect(res.data.takedown?.ref).toBe('test-record')
  })

  it('restores takendown records', async ({
    network,
    subjects: { recordSubject },
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: recordSubject,
        takedown: { applied: false },
      },
      {
        encoding: 'application/json',
        headers: network.pds.adminAuthHeaders(),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        uri: recordSubject.uri,
      },
      { headers: network.pds.adminAuthHeaders() },
    )
    assert(ComAtprotoRepoStrongRef.isMain(res.data.subject))
    expect(res.data.subject.uri).toEqual(recordSubject.uri)
    expect(res.data.takedown?.applied).toBe(false)
    expect(res.data.takedown?.ref).toBeUndefined()
  })

  describe('blob takedown', () => {
    it('takes down blobs', async ({ network, subjects: { blobSubject } }) => {
      const agent = network.pds.getAgent()
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: blobSubject,
          takedown: { applied: true, ref: 'test-blob' },
        },
        {
          encoding: 'application/json',
          headers: network.pds.adminAuthHeaders(),
        },
      )
      const res = await agent.api.com.atproto.admin.getSubjectStatus(
        {
          did: blobSubject.did,
          blob: blobSubject.cid,
        },
        { headers: network.pds.adminAuthHeaders() },
      )
      assert(ComAtprotoAdminDefs.isRepoBlobRef(res.data.subject))
      expect(res.data.subject.did).toEqual(blobSubject.did)
      assert(ComAtprotoAdminDefs.isRepoBlobRef(res.data.subject))
      expect(res.data.subject.cid).toEqual(blobSubject.cid)
      expect(res.data.takedown?.applied).toBe(true)
      expect(res.data.takedown?.ref).toBe('test-blob')
    })

    it('removes blob from the store', async ({
      network,
      subjects: { blobSubject, blobRef },
    }) => {
      const tryGetBytes = network.pds.ctx
        .blobstore(blobSubject.did)
        .getBytes(blobRef.image.ref)
      await expect(tryGetBytes).rejects.toThrow(BlobNotFoundError)
    })

    it('prevents blob from being referenced again.', async ({
      sc,
      subjects: { blobRef },
    }) => {
      const referenceBlob = sc.post(sc.dids.carol, 'pic', [], [blobRef])
      await expect(referenceBlob).rejects.toThrow('Could not find blob:')
    })

    it('prevents blob from being reuploaded', async ({ sc }) => {
      const attempt = sc.uploadFile(
        sc.dids.carol,
        assetPath('key-alt.jpg'),
        'image/jpeg',
      )
      await expect(attempt).rejects.toThrow(
        'Blob has been takendown, cannot re-upload',
      )
    })

    it('prevents image blob from being served.', async ({
      network,
      sc,
      subjects: { blobRef },
    }) => {
      const agent = network.pds.getAgent()
      const attempt = agent.api.com.atproto.sync.getBlob({
        did: sc.dids.carol,
        cid: blobRef.image.ref.toString(),
      })
      await expect(attempt).rejects.toThrow('Blob not found')
    })

    it('restores blob when takedown is removed', async ({
      network,
      sc,
      subjects: { blobSubject, blobRef },
    }) => {
      const agent = network.pds.getAgent()
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: blobSubject,
          takedown: { applied: false },
        },
        {
          encoding: 'application/json',
          headers: network.pds.adminAuthHeaders(),
        },
      )

      // Can post and reference blob
      const post = await sc.post(sc.dids.carol, 'pic', [], [blobRef])
      expect(post.images[0].image.ref.equals(blobRef.image.ref)).toBeTruthy()

      // Can fetch through image server
      const res = await agent.api.com.atproto.sync.getBlob({
        did: sc.dids.carol,
        cid: blobRef.image.ref.toString(),
      })

      expect(res.data.byteLength).toBeGreaterThan(9000)
    })

    it('prevents blobs of takendown accounts from being served.', async ({
      network,
      sc,
      subjects: { blobRef },
    }) => {
      const agent = network.pds.getAgent()
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.carol,
          },
          takedown: { applied: true },
        },
        {
          encoding: 'application/json',
          headers: network.pds.adminAuthHeaders(),
        },
      )
      const blobParams = {
        did: sc.dids.carol,
        cid: blobRef.image.ref.toString(),
      }
      // public, disallow
      const attempt1 = agent.api.com.atproto.sync.getBlob(blobParams)
      await expect(attempt1).rejects.toThrow(/Repo has been takendown/)
      // logged-in, disallow
      const attempt2 = agent.api.com.atproto.sync.getBlob(blobParams, {
        headers: sc.getHeaders(sc.dids.bob),
      })
      await expect(attempt2).rejects.toThrow(/Repo has been takendown/)
      // logged-in as account, allow
      const res1 = await agent.api.com.atproto.sync.getBlob(blobParams, {
        headers: sc.getHeaders(sc.dids.carol),
      })
      expect(res1.data.byteLength).toBeGreaterThan(9000)
      // admin role, allow
      const res2 = await agent.api.com.atproto.sync.getBlob(blobParams, {
        headers: network.pds.adminAuthHeaders(),
      })
      expect(res2.data.byteLength).toBeGreaterThan(9000)
      // revert takedown
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.carol,
          },
          takedown: { applied: false },
        },
        {
          encoding: 'application/json',
          headers: network.pds.adminAuthHeaders(),
        },
      )
    })
  })
})
