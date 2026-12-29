import { setTimeout } from 'node:timers/promises'
import { backoffMs } from '@atproto/common'
import { type AtUriString, isCidString } from '@atproto/lex-schema'
import { type CommitCreateEvent, Jetstream } from '../jetstream/service.js'
import { app } from '../lexicons/index.js'
import { verificationLogger } from '../logger.js'
import { isCausedBySignal } from '../util.js'
import type { VerificationService } from '../verification/service.js'

type VerificationRecord = app.bsky.graph.verification.Main

// @NOTE Jetstream instances timestamp events independently. Request a short
// overlap on the wire only; both verification writes tolerate redelivery.
const REPLAY_OVERLAP_US = 5_000_000

export class VerificationListener {
  private cursor?: number
  private startLive = false
  private readonly jetstream: Jetstream
  private readonly collection = app.bsky.graph.verification.$nsid
  private running?: Promise<void>

  constructor(
    private readonly verificationService: Pick<
      VerificationService,
      | 'create'
      | 'markRevoked'
      | 'getFirehoseCursor'
      | 'initializeFirehoseCursor'
      | 'updateFirehoseCursor'
    >,
    jetstreamUrl: string,
    verifierIssuersToIndex?: string[],
  ) {
    this.jetstream = new Jetstream({
      endpoint: jetstreamUrl,
      getCursor: () => {
        if (this.startLive) {
          this.startLive = false
          return undefined
        }
        return this.cursor === undefined
          ? undefined
          : Math.max(0, this.cursor - REPLAY_OVERLAP_US)
      },
      wantedCollections: [this.collection],
      wantedDids: verifierIssuersToIndex,
    })
  }

  async getCursor() {
    return this.verificationService.getFirehoseCursor()
  }

  start() {
    return (this.running ??= this.listen())
  }

  private async retry(
    step: 'initialize' | 'apply' | 'checkpoint',
    operation: () => Promise<unknown>,
    cursor?: number,
  ) {
    const { signal } = this.jetstream
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        await operation()
        return
      } catch (err) {
        verificationLogger.error(
          { err, step, cursor },
          'Retrying verification write',
        )
        try {
          await setTimeout(backoffMs(attempt, 100, 30_000), undefined, {
            signal,
          })
        } catch (err) {
          if (!isCausedBySignal(err, signal)) throw err
        }
      }
    }
  }

  private async persist(cursor: number, write: () => Promise<unknown>) {
    await this.retry('apply', write, cursor)
    // @NOTE Distinct events can share a timestamp. Only the checkpoint,
    // not the verification write, is monotonic.
    if (this.cursor === undefined || cursor > this.cursor) {
      await this.retry(
        'checkpoint',
        async () => {
          this.cursor =
            await this.verificationService.updateFirehoseCursor(cursor)
        },
        cursor,
      )
    }
  }

  private async listen() {
    // @NOTE Save a replay point before the first live dial. A shutdown during
    // the first write can discard buffered events while the DB is unavailable.
    const start = Date.now() * 1000
    const { signal } = this.jetstream
    await this.retry('initialize', async () => {
      while (!signal.aborted) {
        const saved = await this.getCursor()
        if (saved !== null) {
          this.cursor = saved
          return
        }
        if (signal.aborted) return
        if (await this.verificationService.initializeFirehoseCursor(start)) {
          this.cursor = start
          this.startLive = true
          return
        }
        // @NOTE Another daemon initialized first. Read its position even
        // if both daemons proposed the same timestamp.
      }
    })
    if (signal.aborted) return
    await this.jetstream.start({
      onCreate: {
        [this.collection]: async (e: CommitCreateEvent<VerificationRecord>) => {
          const recordValidity = app.bsky.graph.verification.main.$safeParse(
            e.commit.record,
          )

          if (!recordValidity.success) {
            verificationLogger.error(
              recordValidity.reason,
              'Invalid verification record in the firehose',
            )
            return
          }

          const { subject, handle, displayName, createdAt } =
            recordValidity.value
          const { rkey, collection, cid } = e.commit
          const uri: AtUriString = `at://${e.did}/${collection}/${rkey}`
          // PostgreSQL text cannot store NUL in an otherwise valid display name.
          if (!isCidString(cid) || displayName.includes('\0')) {
            verificationLogger.error('Invalid verification CID or display name')
            return
          }
          await this.persist(e.time_us, () =>
            this.verificationService.create([
              {
                uri,
                cid,
                issuer: e.did,
                subject,
                handle,
                displayName,
                createdAt,
              },
            ]),
          )
        },
      },
      onDelete: {
        [this.collection]: async (e) => {
          const uri: AtUriString = `at://${e.did}/${e.commit.collection}/${e.commit.rkey}`
          await this.persist(e.time_us, () =>
            this.verificationService.markRevoked({ uris: [uri] }),
          )
        },
      },
    })
  }

  async stop() {
    await this.jetstream.close()
    await this.running
  }
}
