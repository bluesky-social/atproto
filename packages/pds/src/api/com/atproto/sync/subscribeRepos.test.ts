import { assert, expect, it, vi } from 'vitest'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { events } from '../../../../events.js'
import type { com } from '../../../../lexicons/index.js'
import type { SeqEvt } from '../../../../sequencer/events.js'
import { Outbox } from '../../../../sequencer/outbox.js'
import subscribeRepos from './subscribeRepos.js'

type Handler = (ctx: {
  params: { cursor?: number }
  signal: AbortSignal
}) => AsyncGenerator<com.atproto.sync.subscribeRepos.$Message>

function handler(ctx: AppContext): Handler {
  let registered: Handler | undefined
  subscribeRepos(
    {
      add: (_schema: unknown, fn: Handler) => {
        registered = fn
      },
    } as unknown as Server,
    ctx,
  )
  assert(registered)
  return registered
}

function context(): AppContext {
  return {
    cfg: { subscription: { maxBuffer: 100, repoBackfillLimitMs: 60000 } },
    sequencer: { curr: async () => 1, next: async () => null },
  } as unknown as AppContext
}

// Records when the handler registers a subscriber and when it releases it.
function trackSubscribers() {
  const log: Array<'open' | 'close'> = []
  const spy = vi
    .spyOn(events, 'subscribeReposSubscriber')
    .mockImplementation(() => {
      log.push('open')
      return {
        [Symbol.dispose]: () => {
          log.push('close')
        },
      }
    })
  return { log, [Symbol.dispose]: () => spy.mockRestore() }
}

it('balances subscriber counts when cursor validation fails', async () => {
  using subscribers = trackSubscribers()
  const stream = handler(context())({
    params: { cursor: 2 },
    signal: new AbortController().signal,
  })
  await expect(stream.next()).rejects.toThrow('Cursor in the future.')
  expect(subscribers.log).toEqual(['open', 'close'])
})

it('counts each delivery and releases subscribers when the consumer closes', async () => {
  using subscribers = trackSubscribers()
  using emitted = vi.spyOn(events, 'subscribeReposEmitted')
  using outbox = vi
    .spyOn(Outbox.prototype, 'events')
    .mockImplementation(async function* () {
      yield {
        type: 'commit',
        seq: 1,
        time: '2026-12-09T00:00:00.000Z',
        evt: { ops: [{}, {}] },
      } as unknown as SeqEvt
    })
  const run = handler(context())
  for (let i = 0; i < 2; i++) {
    const stream = run({ params: {}, signal: new AbortController().signal })
    expect((await stream.next()).done).toBe(false)
    expect(subscribers.log.at(-1)).toEqual('open')
    await stream.return(undefined)
  }
  expect(emitted.mock.calls).toEqual([
    ['commit', 2],
    ['commit', 2],
  ])
  expect(subscribers.log).toEqual(['open', 'close', 'open', 'close'])
  expect(outbox).toHaveBeenCalledTimes(2)
})
