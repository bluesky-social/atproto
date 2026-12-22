import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { resolveHandle } from '../../../../handlers/resolveHandle.js'
import { com } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.identity.resolveHandle, async ({ params }) => {
    const result = await resolveHandle(params, ctx)
    return {
      encoding: 'application/json',
      body: result,
    }
  })
}
