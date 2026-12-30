import { setTimeout as delay } from 'node:timers/promises'
import { MINUTE, allFulfilled } from '@atproto/common'
import type { DidString } from '@atproto/syntax'
import { AuthRequiredError, InvalidRequestError } from '@atproto/xrpc-server'
import type { AccountManager } from './account-manager/account-manager.js'
import type { ActorStore } from './actor-store/actor-store.js'
import { events } from './events.js'
import { accountDeletionLogger as log } from './logger.js'
import type { Sequencer } from './sequencer/index.js'

export type AccountDeleterOptions = {
  /** How often to look for hidden stores whose data is left to remove. */
  sweepIntervalMs?: number
  /**
   * How long a hidden store must stay unchanged before its data is removed.
   * Longer than any request runs: one that opened the store before it was
   * hidden may still write the account's blobs. Also how long a store without
   * an account must stay unchanged for a deletion to take it, since a more
   * recent one may belong to an account being created.
   */
  removalDelayMs?: number
}

/**
 * Deletes accounts. {@link AccountDeleter.delete} hides the account's store,
 * sequences its tombstone and deletes its rows, each step idempotent: a
 * request that fails is finished by retrying it. A hidden store records that
 * the account's data is still to remove, which a sweep does once it has been
 * hidden for longer than any request runs, retrying until it succeeds.
 */
export class AccountDeleter implements AsyncDisposable {
  private readonly abortController = new AbortController()
  private readonly sweepIntervalMs: number
  private readonly removalDelayMs: number
  private readonly inflight = new Map<DidString, Promise<void>>()
  private running?: Promise<void>

  get signal(): AbortSignal {
    return this.abortController.signal
  }

  get destroyed(): boolean {
    return this.signal.aborted
  }

  constructor(
    private readonly accountManager: AccountManager,
    private readonly actorStore: ActorStore,
    private readonly sequencer: Sequencer,
    opts: AccountDeleterOptions = {},
  ) {
    this.sweepIntervalMs = opts.sweepIntervalMs ?? MINUTE
    this.removalDelayMs = opts.removalDelayMs ?? 10 * MINUTE
  }

  /**
   * Deletes the account. Once this resolves true, no request reaches it, the
   * network has been told, and its handle is free. Its data is removed in the
   * background. Resolves false when the DID has neither an account, a
   * deletion in progress, nor a store left unchanged for `removalDelayMs`
   * here: a more recent store without an account may belong to an account
   * being created.
   *
   * With `checkTakedown`, as the account holder asks for it: the account must
   * exist, and not be taken down.
   */
  async delete(
    did: DidString,
    opts: { checkTakedown?: boolean } = {},
  ): Promise<boolean> {
    const status = await this.accountManager.getAccountAdminStatus(did)
    if (opts.checkTakedown) {
      if (!status) {
        throw new InvalidRequestError('account not found', 'AccountNotFound')
      }
      if (status.takedown.applied) {
        throw new AuthRequiredError(
          'Account has been taken down',
          'AccountTakedown',
        )
      }
    } else if (
      !status &&
      !(await this.actorStore.isDeleting(did)) &&
      !(await this.isLeftBehind(did))
    ) {
      return false
    }

    // The account's rows go last: until then, the account can still be found
    // to retry its deletion, and the sweep leaves its data alone.
    await this.actorStore.hide(did)
    await this.sequencer.sequenceAccountDeletion(did)
    await this.accountManager.deleteAccount(did, {
      checkTakedown: opts.checkTakedown,
    })
    return true
  }

  // A store without an account that hasn't changed for longer than any request
  // runs isn't one being created: it was left behind
  private async isLeftBehind(did: DidString): Promise<boolean> {
    const changedAt = await this.actorStore.changedAt(did)
    return (
      changedAt !== undefined && Date.now() - changedAt >= this.removalDelayMs
    )
  }

  start(): void {
    this.signal.throwIfAborted()
    this.running ??= this.run()
  }

  /**
   * Waits for the removals in flight, then removes every hidden store at
   * once, without waiting for its removal delay.
   */
  async processAll(): Promise<void> {
    await allFulfilled(this.inflight.values())
    await this.sweep({ now: true })
  }

  /** Stops the sweep and the removals in flight, and waits for them. */
  async destroy(): Promise<void> {
    this.abortController.abort()
    await allFulfilled([this.running, ...this.inflight.values()])
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.destroy()
  }

  private async run(): Promise<void> {
    while (!this.destroyed) {
      await this.sweep()
      await delay(this.sweepIntervalMs, undefined, {
        signal: this.signal,
      }).catch((err) => {
        if (!this.destroyed) throw err
      })
    }
  }

  // Never throws
  // With `now`, ignores the removal delay
  private async sweep(opts: { now?: boolean } = {}): Promise<void> {
    let dids: DidString[]
    try {
      await this.actorStore.releaseAbandonedClaims()
      dids = await this.actorStore.listHidden()
    } catch (err) {
      log.error({ err }, 'failed to list hidden stores, will retry')
      return
    }
    for (const did of dids) {
      if (this.destroyed) return
      await this.removeData(did, opts)
    }
  }

  // At most one removal per DID at a time in this process. Never throws.
  private async removeData(
    did: DidString,
    opts: { now?: boolean },
  ): Promise<void> {
    // One that respects the delay may leave the store: with `now`, wait for
    // it, then remove the store regardless
    for (let work = this.inflight.get(did); work;) {
      if (!opts.now) return work
      await work
      work = this.inflight.get(did)
    }
    const work = this.remove(did, opts).finally(() => this.inflight.delete(did))
    this.inflight.set(did, work)
    return work
  }

  private async remove(did: DidString, opts: { now?: boolean }): Promise<void> {
    try {
      const hiddenAt = await this.actorStore.hiddenAt(did)
      if (hiddenAt === undefined) return
      if (!opts.now && Date.now() - hiddenAt < this.removalDelayMs) return
      // Hidden for longer than the delay, yet its account exists: its
      // deletion stopped before deleting the rows (a failed request nobody
      // retried, or a takedown that landed during it), or a release that
      // ignores hidden stores re-created the account
      if (await this.accountManager.getAccountAdminStatus(did)) {
        events.accountDeletionStuck()
        log.warn(
          { did },
          'hidden store of an existing account: retry its deletion, or move the store back to restore the account',
        )
        return
      }
      // Another process may be removing it
      if (!(await this.actorStore.removeHidden(did, { signal: this.signal }))) {
        return
      }
      events.accountDeletionCompleted()
      log.info({ did }, 'account data removed')
    } catch (err) {
      if (this.destroyed) {
        log.info(
          { did },
          'account data removal stopped, the next sweep resumes it',
        )
        return
      }
      events.accountDeletionFailure()
      log.error({ err, did }, 'failed to remove account data, will retry')
    }
  }
}
