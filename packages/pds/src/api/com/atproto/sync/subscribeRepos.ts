import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { events } from '../../../../events.js'
import { com } from '../../../../lexicons/index.js'
import { httpLogger } from '../../../../logger.js'
import { Outbox } from '../../../../sequencer/outbox.js'

export default function (server: Server, ctx: AppContext) {
  server.add(
    com.atproto.sync.subscribeRepos,
    async function* ({
      params,
      signal,
    }): AsyncGenerator<com.atproto.sync.subscribeRepos.$Message> {
      events.subscribeReposSubscriber(1)
      try {
        const { cursor } = params
        const outbox = new Outbox(ctx.sequencer, {
          maxBufferSize: ctx.cfg.subscription.maxBuffer,
        })
        httpLogger.info(
          { cursor },
          'request to com.atproto.sync.subscribeRepos',
        )

        const backfillTime = new Date(
          Date.now() - ctx.cfg.subscription.repoBackfillLimitMs,
        ).toISOString()
        let outboxCursor: number | undefined = undefined
        if (cursor !== undefined) {
          const [next, curr] = await Promise.all([
            ctx.sequencer.next(cursor),
            ctx.sequencer.curr(),
          ])
          if (cursor > (curr ?? 0)) {
            throw new InvalidRequestError(
              'Cursor in the future.',
              'FutureCursor',
            )
          } else if (next && next.sequencedAt < backfillTime) {
            // if cursor is before backfill time, find earliest cursor from backfill window
            events.subscribeReposEmitted('info')
            yield com.atproto.sync.subscribeRepos.info.$build({
              name: 'OutdatedCursor',
              message:
                'Requested cursor exceeded limit. Possibly missing events',
            })
            const startEvt = await ctx.sequencer.earliestAfterTime(backfillTime)
            outboxCursor = startEvt?.seq ? startEvt.seq - 1 : undefined
          } else {
            outboxCursor = cursor
          }
        }

        for await (const evt of outbox.events(outboxCursor, signal)) {
          if (evt.type === 'commit') {
            events.subscribeReposEmitted('commit', evt.evt.ops.length)
            yield com.atproto.sync.subscribeRepos.commit.$build({
              seq: evt.seq,
              time: evt.time,
              ...evt.evt,
            })
          } else if (evt.type === 'sync') {
            events.subscribeReposEmitted('sync')
            yield com.atproto.sync.subscribeRepos.sync.$build({
              seq: evt.seq,
              time: evt.time,
              ...evt.evt,
            })
          } else if (evt.type === 'identity') {
            events.subscribeReposEmitted('identity')
            yield com.atproto.sync.subscribeRepos.identity.$build({
              seq: evt.seq,
              time: evt.time,
              ...evt.evt,
            })
          } else if (evt.type === 'account') {
            events.subscribeReposEmitted('account')
            yield com.atproto.sync.subscribeRepos.account.$build({
              seq: evt.seq,
              time: evt.time,
              ...evt.evt,
            })
          }
        }
      } finally {
        events.subscribeReposSubscriber(-1)
      }
    },
  )
}
