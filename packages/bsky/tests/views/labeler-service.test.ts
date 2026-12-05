import assert from 'node:assert'
import { describe, expect } from 'vitest'
import {
  AppBskyEmbedRecord,
  AppBskyLabelerDefs,
  ComAtprotoModerationDefs,
  ids,
} from '@atproto/api'
import { RecordRef, usersSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot, stripViewerFromLabeler } from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  const pdsAgent = sc.network.pds.getAgent()
  await usersSeed(sc)
  const { alice, bob, carol } = sc.dids
  await sc.follow(alice, bob)
  await sc.follow(bob, alice)
  await sc.follow(bob, carol)

  const aliceRes = await pdsAgent.api.com.atproto.repo.createRecord(
    {
      repo: alice,
      collection: ids.AppBskyLabelerService,
      rkey: 'self',
      record: {
        policies: {
          labelValues: ['spam', '!hide', 'scam', 'impersonation'],
        },
        createdAt: new Date().toISOString(),
      },
    },
    { headers: sc.getHeaders(alice), encoding: 'application/json' },
  )
  await pdsAgent.api.com.atproto.repo.createRecord(
    {
      repo: bob,
      collection: ids.AppBskyLabelerService,
      rkey: 'self',
      record: {
        policies: {
          labelValues: ['nudity', 'sexual', 'porn'],
        },
        createdAt: new Date().toISOString(),
      },
    },
    { headers: sc.getHeaders(bob), encoding: 'application/json' },
  )

  const aliceService = new RecordRef(aliceRes.data.uri, aliceRes.data.cid)

  await sc.like(bob, aliceService)
})
  // The ref of alice's labeler service, which the seed created.
  .extend('aliceService', { scope: 'file' }, async ({ network, sc }) => {
    const pdsAgent = network.pds.getAgent()
    const { data } = await pdsAgent.api.com.atproto.repo.getRecord({
      repo: sc.dids.alice,
      collection: ids.AppBskyLabelerService,
      rkey: 'self',
    })
    assert(data.cid)
    return new RecordRef(data.uri, data.cid)
  })

describe('labeler service views', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('fetches labelers', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const view = await agent.api.app.bsky.labeler.getServices(
      { dids: [alice, bob, 'did:example:missing'] },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )

    expect(forSnapshot(view.data)).toMatchSnapshot()
  })

  it('fetches labelers detailed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const view = await agent.api.app.bsky.labeler.getServices(
      { dids: [alice, bob, 'did:example:missing'], detailed: true },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )

    expect(forSnapshot(view.data)).toMatchSnapshot()
  })

  it('fetches labelers unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: authed } = await agent.api.app.bsky.labeler.getServices(
      { dids: [alice] },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.labeler.getServices({
      dids: [alice],
    })
    expect(unauthed.views).toEqual(authed.views.map(stripViewerFromLabeler))
  })

  it('fetches multiple labelers unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: authed } = await agent.api.app.bsky.labeler.getServices(
      {
        dids: [alice, bob, 'did:example:missing'],
      },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.labeler.getServices({
      dids: [alice, bob, 'did:example:missing'],
    })
    expect(unauthed.views.length).toBeGreaterThan(0)
    expect(unauthed.views).toEqual(authed.views.map(stripViewerFromLabeler))
  })

  it('renders a post embed of a labeler', async ({
    network,
    sc,
    aliceService,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice } = sc.dids
    const postRes = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.bob },
      {
        text: 'check out this labeler',
        embed: {
          $type: 'app.bsky.embed.record',
          record: aliceService.raw,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.bob),
    )

    await network.processAll()

    const postViews = await agent.api.app.bsky.feed.getPosts({
      uris: [postRes.uri],
    })
    const serviceViews = await agent.api.app.bsky.labeler.getServices({
      dids: [alice],
    })
    assert(AppBskyEmbedRecord.isView(postViews.data.posts[0].embed))
    expect(postViews.data.posts[0].embed.record).toMatchObject(
      serviceViews.data.views[0],
    )
  })

  it('renders profile as labeler in non-detailed profile views', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: res } = await agent.api.app.bsky.actor.searchActors(
      { q: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyActorSearchActors,
        ),
      },
    )
    expect(res.actors.length).toBe(1)
    expect(res.actors[0].associated?.labeler).toBe(true)
  })

  it('blocked by labeler takedown', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await network.bsky.ctx.dataplane.takedownActor({ did: alice })
    const res = await agent.api.app.bsky.labeler.getServices(
      { dids: [alice, bob] },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )
    expect(res.data.views.length).toBe(1)
    // @ts-ignore
    expect(res.data.views[0].creator.did).toEqual(bob)

    // Cleanup
    await network.bsky.ctx.dataplane.untakedownActor({ did: alice })
  })

  it(`returns additional labeler data`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { bob, carol } = sc.dids
    await pdsAgent.api.com.atproto.repo.createRecord(
      {
        repo: carol,
        collection: ids.AppBskyLabelerService,
        rkey: 'self',
        record: {
          policies: {
            labelValues: ['spam', '!hide', 'scam', 'impersonation'],
          },
          createdAt: new Date().toISOString(),
          reasonTypes: [ComAtprotoModerationDefs.REASONOTHER],
          subjectTypes: ['record'],
          subjectCollections: ['app.bsky.feed.post'],
        },
      },
      { headers: sc.getHeaders(carol), encoding: 'application/json' },
    )
    await network.processAll()

    const view = await agent.api.app.bsky.labeler.getServices(
      { dids: [carol], detailed: true },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyLabelerGetServices,
        ),
      },
    )

    const labelerView = view.data.views[0]
    expect(AppBskyLabelerDefs.isLabelerViewDetailed(labelerView)).toBe(true)
    // for TS only
    if (!AppBskyLabelerDefs.isLabelerViewDetailed(labelerView)) return
    expect(labelerView).toBeTruthy()
    expect(labelerView.reasonTypes).toEqual([
      ComAtprotoModerationDefs.REASONOTHER,
    ])
    expect(labelerView.subjectTypes).toEqual(['record'])
    expect(labelerView.subjectCollections).toEqual(['app.bsky.feed.post'])
    expect(forSnapshot(view.data)).toMatchSnapshot()
  })
})
