import { isUriString } from '@atproto/lex-schema'
import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.label.queryLabels, {
    auth: ctx.authVerifier.standardReadOrModServiceOptional(),
    handler: async ({ params }) => {
      const { uriPatterns, sources } = params

      if (!sources?.length) {
        throw new InvalidRequestError('source dids are required')
      }

      if (uriPatterns.some(includesWildcard)) {
        throw new InvalidRequestError('wildcards not supported')
      }

      // @TODO Should this be enforced at the schema level?
      if (!uriPatterns.every(isUriString)) {
        throw new InvalidRequestError('invalid uri pattern')
      }

      const labelMap = await ctx.hydrator.label.getLabelsForSubjects(
        uriPatterns,
        {
          dids: sources,
          redact: new Set(),
        },
      )
      const labels = uriPatterns.flatMap((sub) => labelMap.getBySubject(sub))

      return {
        encoding: 'application/json',
        body: { labels },
      }
    },
  })
}

function includesWildcard(str: string) {
  return str.includes('*')
}
