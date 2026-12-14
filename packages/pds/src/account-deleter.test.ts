import { describe, expect, it, vi } from 'vitest'
import type { DidString } from '@atproto/syntax'
import { AccountDeleter } from './account-deleter.js'
import type { AccountManager } from './account-manager/account-manager.js'
import type { ActorStore } from './actor-store/actor-store.js'
import { events } from './events.js'
import type { Sequencer } from './sequencer/index.js'

const did = 'did:example:alice' as DidString

describe(AccountDeleter, () => {
  it('aborts the removals in flight on destroy, and waits for them', async () => {
    let stopped = false
    const removeHidden = vi.fn(
      (_did: DidString, options?: { signal?: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            // Stops some time after being aborted
            setTimeout(() => {
              stopped = true
              reject(options.signal?.reason)
            }, 10)
          })
        }),
    )
    const deleter = new AccountDeleter(
      { getAccountAdminStatus: async () => null } as unknown as AccountManager,
      {
        listHidden: async () => [did],
        releaseAbandonedClaims: async () => {},
        hiddenAt: async () => 0,
        removeHidden,
      } as unknown as ActorStore,
      {} as Sequencer,
    )
    using failure = vi.spyOn(events, 'accountDeletionFailure')

    deleter.start()
    await vi.waitFor(() => expect(removeHidden).toHaveBeenCalled())
    await deleter.destroy()

    expect(stopped).toBe(true)
    const [, options] = removeHidden.mock.calls[0]
    expect(options?.signal?.aborted).toBe(true)
    expect(failure).not.toHaveBeenCalled()
  })

  it('leaves a store hidden for less than the removal delay', async () => {
    const hiddenAt = vi.fn(async () => Date.now())
    const removeHidden = vi.fn(async () => {})
    const deleter = new AccountDeleter(
      { getAccountAdminStatus: async () => null } as unknown as AccountManager,
      {
        listHidden: async () => [did],
        releaseAbandonedClaims: async () => {},
        hiddenAt,
        removeHidden,
      } as unknown as ActorStore,
      {} as Sequencer,
      { removalDelayMs: 60_000 },
    )

    deleter.start()
    await vi.waitFor(() => expect(hiddenAt).toHaveBeenCalled())
    await deleter.destroy()

    expect(removeHidden).not.toHaveBeenCalled()
  })

  it('removes a store when processAll overlaps a sweep that leaves it', async () => {
    const gate = Promise.withResolvers<void>()
    const hiddenAt = vi.fn(async () => {
      await gate.promise
      return Date.now()
    })
    const removeHidden = vi.fn(async () => {})
    const deleter = new AccountDeleter(
      { getAccountAdminStatus: async () => null } as unknown as AccountManager,
      {
        listHidden: async () => [did],
        releaseAbandonedClaims: async () => {},
        hiddenAt,
        removeHidden,
      } as unknown as ActorStore,
      {} as Sequencer,
      { removalDelayMs: 60_000 },
    )

    // The periodic sweep reaches the store first, and leaves it
    deleter.start()
    const processed = deleter.processAll()
    await vi.waitFor(() => expect(hiddenAt).toHaveBeenCalled())
    gate.resolve()
    await processed
    await deleter.destroy()

    expect(hiddenAt).toHaveBeenCalledTimes(2)
    expect(removeHidden).toHaveBeenCalledOnce()
  })

  it('reports a hidden store whose account still exists', async () => {
    const removeHidden = vi.fn(async () => {})
    const deleter = new AccountDeleter(
      {
        getAccountAdminStatus: async () => ({
          takedown: { applied: true },
          deactivated: { applied: false },
        }),
      } as unknown as AccountManager,
      {
        listHidden: async () => [did],
        releaseAbandonedClaims: async () => {},
        hiddenAt: async () => 0,
        removeHidden,
      } as unknown as ActorStore,
      {} as Sequencer,
    )
    using stuck = vi.spyOn(events, 'accountDeletionStuck')

    await deleter.processAll()

    expect(stuck).toHaveBeenCalledOnce()
    expect(removeHidden).not.toHaveBeenCalled()
  })
})
