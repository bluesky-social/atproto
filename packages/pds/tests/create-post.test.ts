import { describe, expect } from 'vitest'
import {
  type AppBskyFeedPost,
  AppBskyRichtextFacet,
  AtUri,
  RichText,
  type Un$Typed,
} from '@atproto/api'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import basicSeed from './seeds/basic.js'

const it = seedTest(basicSeed, noAppViewTest)

describe('pds posts record creation', () => {
  it('allows for creating posts with tags', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const post: Un$Typed<AppBskyFeedPost.Record> = {
      text: 'hello world',
      tags: ['javascript', 'hehe'],
      createdAt: new Date().toISOString(),
    }

    const res = await agent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      post,
      sc.getHeaders(sc.dids.alice),
    )
    const { value: record } = await agent.api.app.bsky.feed.post.get({
      repo: sc.dids.alice,
      rkey: new AtUri(res.uri).rkey,
    })

    expect(record).toBeTruthy()
    expect(record.tags).toEqual(['javascript', 'hehe'])
  })

  it('handles RichText tag facets as well', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const rt = new RichText({ text: 'hello #world' })
    await rt.detectFacets(agent)

    const post: Un$Typed<AppBskyFeedPost.Record> = {
      text: rt.text,
      facets: rt.facets,
      createdAt: new Date().toISOString(),
    }

    const res = await agent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      post,
      sc.getHeaders(sc.dids.alice),
    )
    const { value: record } = await agent.api.app.bsky.feed.post.get({
      repo: sc.dids.alice,
      rkey: new AtUri(res.uri).rkey,
    })

    expect(record).toBeTruthy()
    expect(
      record.facets?.every((f) => {
        return AppBskyRichtextFacet.isTag(f.features[0])
      }),
    ).toBeTruthy()
  })
})
