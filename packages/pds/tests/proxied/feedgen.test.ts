import { describe, expect } from 'vitest'
import { AtUri } from '@atproto/api'
import { InvalidRequestError } from '@atproto/xrpc-server'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot } from '../_util.js'
import basicSeed from '../seeds/basic.js'

const it = networkTestWithSeed((sc) =>
  basicSeed(sc, { addModLabels: sc.network.bsky }),
).extend('feedUri', { scope: 'file' }, async ({ network, sc }) => {
  const agent = network.pds.getAgent()
  const feedUri = AtUri.make(
    sc.dids.alice,
    'app.bsky.feed.generator',
    'mutuals',
  )

  const feedGen = await network.createFeedGen({
    [feedUri.toString()]: ({ params }) => {
      if (params.feed !== feedUri.toString()) {
        throw new InvalidRequestError('Unknown feed')
      }
      return {
        encoding: 'application/json',
        body: {
          feed: [
            { post: sc.posts[sc.dids.alice][0].ref.uriStr },
            { post: sc.posts[sc.dids.carol][0].ref.uriStr },
          ],
        },
      }
    },
  })

  // publish feed
  await agent.api.app.bsky.feed.generator.create(
    { repo: sc.dids.alice, rkey: feedUri.rkey },
    {
      did: feedGen.did,
      displayName: 'Test feed',
      createdAt: new Date().toISOString(),
    },
    sc.getHeaders(sc.dids.alice),
  )
  await network.processAll()
  return feedUri
})

describe('feedgen proxy view', () => {
  it('performs basic proxy of getFeed', async ({ network, sc, feedUri }) => {
    const agent = network.pds.getAgent()
    const { data: feed } = await agent.api.app.bsky.feed.getFeed(
      { feed: feedUri.toString() },
      {
        headers: { ...sc.getHeaders(sc.dids.alice) },
      },
    )
    expect(forSnapshot(feed)).toMatchSnapshot()
  })
})
