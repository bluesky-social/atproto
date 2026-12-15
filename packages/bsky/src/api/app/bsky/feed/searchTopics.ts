import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { asInvalidRequest } from '../../../../data-plane/index.js'
import { app } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.feed.searchTopics, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ params, signal }) => {
      const result = await ctx.searchClient
        .searchTopics(
          {
            params: {
              query: params.q ?? '',
              limit: params.limit,
            },
          },
          { signal },
        )
        .catch(asInvalidRequest())

      return {
        encoding: 'application/json',
        body: {
          topics: result.topics.map((topic) => ({
            value: topic.value,
            postCount: Number(topic.postCount),
            postCountWindow: Number(topic.postCountWindow),
          })),
        },
      }
    },
  })
}
