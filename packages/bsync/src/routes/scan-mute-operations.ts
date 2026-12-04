import { once } from 'node:events'
import type { ServiceImpl } from '@connectrpc/connect'
import type { AppContext } from '../context.js'
import { createMuteOpChannel } from '../db/schema/mute_op.js'
import type { Service } from '../proto/bsync_connect.js'
import { ScanMuteOperationsResponse } from '../proto/bsync_pb.js'
import { authWithApiKey } from './auth.js'
import { combinedSignals, validCursor } from './util.js'

export default (ctx: AppContext): Partial<ServiceImpl<typeof Service>> => ({
  async scanMuteOperations(req, handlerCtx) {
    authWithApiKey(ctx, handlerCtx)
    const { db, events } = ctx
    const limit = req.limit || 1000
    const cursor = validCursor(req.cursor)

    using signal = combinedSignals(
      ctx.shutdown,
      AbortSignal.timeout(ctx.cfg.service.longPollTimeoutMs),
    )

    let nextMuteOpPromise = once(events, createMuteOpChannel, { signal })

    // awaited later
    void nextMuteOpPromise.catch(() => null)

    const nextMuteOpPageQb = db.db
      .selectFrom('mute_op')
      .selectAll()
      .where('id', '>', cursor ?? -1)
      .orderBy('id', 'asc')
      .limit(limit)

    let ops = await nextMuteOpPageQb.execute()

    // @NOTE NOTIFY channels are per database, not per schema: an event may
    // come from another schema, so keep waiting until a query finds ops.
    while (!ops.length) {
      try {
        await nextMuteOpPromise
      } catch (err) {
        if (ctx.shutdown.aborted) throw err

        return new ScanMuteOperationsResponse({
          operations: [],
          cursor: req.cursor,
        })
      }
      // re-armed before querying, so an op created meanwhile is not missed
      nextMuteOpPromise = once(events, createMuteOpChannel, { signal })
      void nextMuteOpPromise.catch(() => null)
      ops = await nextMuteOpPageQb.execute()
    }

    const lastOp = ops[ops.length - 1]

    return new ScanMuteOperationsResponse({
      operations: ops.map((op) => ({
        id: op.id.toString(),
        type: op.type,
        actorDid: op.actorDid,
        subject: op.subject,
        onlyReposts: op.onlyReposts,
        onlyQuoteposts: op.onlyQuoteposts,
      })),
      cursor: lastOp.id.toString(),
    })
  },
})
