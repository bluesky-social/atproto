import { once } from 'node:events'
import type { ServiceImpl } from '@connectrpc/connect'
import type { AppContext } from '../context.js'
import { createNotifOpChannel } from '../db/schema/notif_op.js'
import type { Service } from '../proto/bsync_connect.js'
import { ScanNotifOperationsResponse } from '../proto/bsync_pb.js'
import { authWithApiKey } from './auth.js'
import { combinedSignals, validCursor } from './util.js'

export default (ctx: AppContext): Partial<ServiceImpl<typeof Service>> => ({
  async scanNotifOperations(req, handlerCtx) {
    authWithApiKey(ctx, handlerCtx)
    const { db, events } = ctx
    const limit = req.limit || 1000
    const cursor = validCursor(req.cursor)

    using signal = combinedSignals(
      ctx.shutdown,
      AbortSignal.timeout(ctx.cfg.service.longPollTimeoutMs),
    )

    let nextNotifOpPromise = once(events, createNotifOpChannel, { signal })

    // awaited later
    void nextNotifOpPromise.catch(() => null)

    const nextNotifOpPageQb = db.db
      .selectFrom('notif_op')
      .selectAll()
      .where('id', '>', cursor ?? -1)
      .orderBy('id', 'asc')
      .limit(limit)

    let ops = await nextNotifOpPageQb.execute()

    // @NOTE NOTIFY channels are per database, not per schema: an event may
    // come from another schema, so keep waiting until a query finds ops.
    while (!ops.length) {
      try {
        await nextNotifOpPromise
      } catch (err) {
        if (ctx.shutdown.aborted) throw err

        return new ScanNotifOperationsResponse({
          operations: [],
          cursor: req.cursor,
        })
      }
      // re-armed before querying, so an op created meanwhile is not missed
      nextNotifOpPromise = once(events, createNotifOpChannel, { signal })
      void nextNotifOpPromise.catch(() => null)
      ops = await nextNotifOpPageQb.execute()
    }

    const lastOp = ops[ops.length - 1]

    return new ScanNotifOperationsResponse({
      operations: ops.map((op) => ({
        id: op.id.toString(),
        actorDid: op.actorDid,
        priority: op.priority ?? undefined,
      })),
      cursor: lastOp.id.toString(),
    })
  },
})
