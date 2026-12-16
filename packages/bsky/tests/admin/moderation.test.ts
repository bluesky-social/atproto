import assert from 'node:assert'
import { describe, expect, vi } from 'vitest'
import {
  type $Typed,
  ComAtprotoAdminDefs,
  ComAtprotoRepoStrongRef,
} from '@atproto/api'
import { wait } from '@atproto/common'
import { postsTest } from '../_fixtures.js'

const it = postsTest
  .extend('subjects', { scope: 'file' }, async ({ sc }) => {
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
    return { repoSubject, recordSubject }
  })
  // An image of carol's first post, once the image server cached it.
  .extend('blob', { scope: 'file' }, async ({ network, sc }) => {
    const post = sc.posts[sc.dids.carol][0]
    const blobRef = post.images[1]
    const blobSubject: $Typed<ComAtprotoAdminDefs.RepoBlobRef> = {
      $type: 'com.atproto.admin.defs#repoBlobRef',
      did: sc.dids.carol,
      cid: blobRef.image.ref.toString(),
    }
    const blobUri = `${network.bsky.url}/blob/${blobSubject.did}/${blobSubject.cid}`
    const imageUri = network.bsky.ctx.views.imgUriBuilder
      .getPresetUri('feed_thumbnail', blobSubject.did, blobSubject.cid)
      .replace(network.bsky.ctx.cfg.publicUrl || '', network.bsky.url)
    // Warm image server cache
    const res = await fetch(imageUri)
    await res.arrayBuffer() // flush response
    assert(res.ok)
    expect(res.headers.get('content-type')).toEqual('image/webp')
    // The cache entry is written alongside the response, and can land after it
    await wait(5) // usually enough for it to land, sparing a miss
    const cached = await vi.waitFor(
      async () => {
        const cached = await fetch(imageUri)
        await cached.arrayBuffer() // flush response
        expect(cached.headers.get('x-cache')).toEqual('hit')
        return cached
      },
      { timeout: 10_000 },
    )
    assert(cached.ok)
    expect(cached.headers.get('content-type')).toEqual('image/webp')
    return { blobSubject, blobUri, imageUri }
  })

describe('moderation', () => {
  it('takes down accounts', async ({
    network,
    sc,
    subjects: { repoSubject },
  }) => {
    const agent = network.bsky.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        encoding: 'application/json',
        headers: await network.modServiceHeaders(
          'com.atproto.admin.updateSubjectStatus',
        ),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        did: repoSubject.did,
      },
      {
        headers: await network.modServiceHeaders(
          'com.atproto.admin.getSubjectStatus',
        ),
      },
    )
    assert(ComAtprotoAdminDefs.isRepoRef(res.data.subject))
    expect(res.data.subject.did).toEqual(sc.dids.bob)
    expect(res.data.takedown?.applied).toBe(true)
    // expect(res.data.takedown?.ref).toBe('test-repo') @TODO add these checks back in once takedown refs make it into dataplane
  })

  it('restores takendown accounts', async ({
    network,
    sc,
    subjects: { repoSubject },
  }) => {
    const agent = network.bsky.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: false },
      },
      {
        encoding: 'application/json',
        headers: await network.modServiceHeaders(
          'com.atproto.admin.updateSubjectStatus',
        ),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        did: repoSubject.did,
      },
      {
        headers: await network.modServiceHeaders(
          'com.atproto.admin.getSubjectStatus',
        ),
      },
    )
    assert(ComAtprotoAdminDefs.isRepoRef(res.data.subject))
    expect(res.data.subject.did).toEqual(sc.dids.bob)
    expect(res.data.takedown?.applied).toBe(false)
    expect(res.data.takedown?.ref).toBeUndefined()
  })

  it('rejects the mod service signed with its account key', async ({
    network,
    subjects: { repoSubject },
  }) => {
    const agent = network.bsky.getAgent()
    await expect(
      agent.api.com.atproto.admin.getSubjectStatus(
        { did: repoSubject.did },
        {
          headers: await network.serviceHeaders(
            network.bsky.ctx.cfg.modServiceDid,
            'com.atproto.admin.getSubjectStatus',
          ),
        },
      ),
    ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
  })

  it('takes down records', async ({ network, subjects: { recordSubject } }) => {
    const agent = network.bsky.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: recordSubject,
        takedown: { applied: true, ref: 'test-record' },
      },
      {
        encoding: 'application/json',
        headers: await network.modServiceHeaders(
          'com.atproto.admin.updateSubjectStatus',
        ),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        uri: recordSubject.uri,
      },
      {
        headers: await network.modServiceHeaders(
          'com.atproto.admin.getSubjectStatus',
        ),
      },
    )
    assert(ComAtprotoRepoStrongRef.isMain(res.data.subject))
    expect(res.data.subject.uri).toEqual(recordSubject.uri)
    expect(res.data.takedown?.applied).toBe(true)
    // expect(res.data.takedown?.ref).toBe('test-record')
  })

  it('restores takendown records', async ({
    network,
    subjects: { recordSubject },
  }) => {
    const agent = network.bsky.getAgent()
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: recordSubject,
        takedown: { applied: false },
      },
      {
        encoding: 'application/json',
        headers: await network.modServiceHeaders(
          'com.atproto.admin.updateSubjectStatus',
        ),
      },
    )
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        uri: recordSubject.uri,
      },
      {
        headers: await network.modServiceHeaders(
          'com.atproto.admin.getSubjectStatus',
        ),
      },
    )
    assert(ComAtprotoRepoStrongRef.isMain(res.data.subject))
    expect(res.data.subject.uri).toEqual(recordSubject.uri)
    expect(res.data.takedown?.applied).toBe(false)
    expect(res.data.takedown?.ref).toBeUndefined()
  })

  describe('blob takedown', () => {
    it('takes down blobs', async ({ network, blob: { blobSubject } }) => {
      const agent = network.bsky.getAgent()
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: blobSubject,
          takedown: { applied: true, ref: 'test-blob' },
        },
        {
          encoding: 'application/json',
          headers: await network.modServiceHeaders(
            'com.atproto.admin.updateSubjectStatus',
          ),
        },
      )
      const res = await agent.api.com.atproto.admin.getSubjectStatus(
        {
          did: blobSubject.did,
          blob: blobSubject.cid,
        },
        {
          headers: await network.modServiceHeaders(
            'com.atproto.admin.getSubjectStatus',
          ),
        },
      )
      assert(ComAtprotoAdminDefs.isRepoBlobRef(res.data.subject))
      expect(res.data.subject.did).toEqual(blobSubject.did)
      expect(res.data.subject.cid).toEqual(blobSubject.cid)
      expect(res.data.takedown?.applied).toBe(true)
      // expect(res.data.takedown?.ref).toBe('test-blob')
    })

    it('prevents resolution of blob', async ({ blob: { blobUri } }) => {
      const resolveBlob = await fetch(blobUri)
      expect(resolveBlob.status).toEqual(404)
      expect(await resolveBlob.json()).toEqual({
        error: 'NotFoundError',
        message: 'Blob not found',
      })
    })

    it('restores blob when takedown is removed', async ({
      network,
      blob: { blobSubject, blobUri, imageUri },
    }) => {
      const agent = network.bsky.getAgent()
      await agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: blobSubject,
          takedown: { applied: false },
        },
        {
          encoding: 'application/json',
          headers: await network.modServiceHeaders(
            'com.atproto.admin.updateSubjectStatus',
          ),
        },
      )

      // Can resolve blob
      const resolveBlob = await fetch(blobUri)
      expect(resolveBlob.status).toEqual(200)

      // Can fetch through image server
      const fetchImage = await fetch(imageUri)
      expect(fetchImage.status).toEqual(200)
      const size = Number(fetchImage.headers.get('content-length'))
      expect(size).toBeGreaterThan(9000)
    })
  })
})
