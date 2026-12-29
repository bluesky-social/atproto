import { describe, expect, vi } from 'vitest'
import type { DataPlaneClient } from '../../src/data-plane/index.js'
import { app } from '../../src/lexicons/index.js'
import {
  SearchPostsV2Response,
  SearchTopicsResponse,
} from '../../src/proto/bsky_pb.js'
import { usersTest } from '../_fixtures.js'

const it = usersTest.extend('client', { scope: 'file' }, ({ network }) =>
  network.bsky.getClient(),
)

describe('topic search', () => {
  it('forwards declared Topic filters to the Search service', async ({
    client,
    network,
  }) => {
    using searchPostsV2 = vi
      .spyOn(network.bsky.ctx.searchClient, 'searchPostsV2')
      .mockResolvedValue(new SearchPostsV2Response())

    await client.call(app.bsky.feed.searchPostsV2, {
      query: 'painting',
      topics: ['Art', 'Watercolor'],
    })

    expect(searchPostsV2).toHaveBeenCalledOnce()
    expect(searchPostsV2).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({
          topics: ['Art', 'Watercolor'],
        }),
      }),
      { signal: expect.any(AbortSignal) },
    )
  })

  it('serves Topic suggestions from Search rather than the typeahead service', async ({
    client,
    network,
  }) => {
    const typeaheadSearchTopics = vi.fn()
    using _typeaheadClient = vi
      .spyOn(network.bsky.ctx, 'typeaheadClient', 'get')
      .mockReturnValue({
        searchTopics: typeaheadSearchTopics,
      } as unknown as DataPlaneClient)
    using searchTopics = vi
      .spyOn(network.bsky.ctx.searchClient, 'searchTopics')
      .mockResolvedValue(
        new SearchTopicsResponse({
          topics: [
            {
              value: 'Art',
              postCount: 123n,
              postCountWindow: 12n,
            },
          ],
        }),
      )

    const result = await client.call(app.bsky.feed.searchTopics, {
      q: 'ar',
      limit: 5,
    })

    expect(result.topics).toEqual([
      { value: 'Art', postCount: 123, postCountWindow: 12 },
    ])
    expect(searchTopics).toHaveBeenCalledWith(
      { params: { query: 'ar', limit: 5 } },
      { signal: expect.any(AbortSignal) },
    )
    expect(typeaheadSearchTopics).not.toHaveBeenCalled()
  })
})
