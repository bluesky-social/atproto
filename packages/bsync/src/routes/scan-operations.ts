import { once } from 'node:events'
import { Timestamp } from '@bufbuild/protobuf'
import type { ServiceImpl } from '@connectrpc/connect'
import type { AppContext } from '../context.js'
import { createOperationChannel } from '../db/schema/operation.js'
import type { Service } from '../proto/bsync_connect.js'
import { ScanOperationsResponse } from '../proto/bsync_pb.js'
import { authWithApiKey } from './auth.js'
import { combinedSignals, validCursor } from './util.js'

export default (ctx: AppContext): Partial<ServiceImpl<typeof Service>> => ({
  async scanOperations(req, handlerCtx) {
    authWithApiKey(ctx, handlerCtx)
    const { db, events } = ctx
    const limit = req.limit || 1000
    const cursor = validCursor(req.cursor)

    using signal = combinedSignals(
      ctx.shutdown,
      AbortSignal.timeout(ctx.cfg.service.longPollTimeoutMs),
    )

    let nextOpPromise = once(events, createOperationChannel, { signal })

    // awaited later
    void nextOpPromise.catch(() => null)

    const nextOpPageQb = db.db
      .selectFrom('operation')
      .selectAll()
      .where('id', '>', cursor ?? -1)
      .orderBy('id', 'asc')
      .limit(limit)

    let ops = await nextOpPageQb.execute()

    // @NOTE NOTIFY channels are per database, not per schema: an event may
    // come from another schema, so keep waiting until a query finds ops.
    while (!ops.length) {
      try {
        await nextOpPromise
      } catch (err) {
        if (ctx.shutdown.aborted) throw err

        return new ScanOperationsResponse({
          operations: [],
          cursor: req.cursor,
        })
      }
      // re-armed before querying, so an op created meanwhile is not missed
      nextOpPromise = once(events, createOperationChannel, { signal })
      void nextOpPromise.catch(() => null)
      ops = await nextOpPageQb.execute()
    }

    const lastOp = ops[ops.length - 1]

    return new ScanOperationsResponse({
      operations: ops.map((op) => ({
        id: op.id.toString(),
        actorDid: op.actorDid,
        namespace: op.namespace,
        key: op.key,
        method: op.method,
        payload: op.payload,
        createdAt: Timestamp.fromDate(op.createdAt),
      })),
      cursor: lastOp.id.toString(),
    })
  },
})
