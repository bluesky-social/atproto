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
  private readonly jetstream: Jetstream
  private readonly collection = app.bsky.graph.verification.$nsid
  private running?: Promise<void>

  constructor(
    private readonly verificationService: Pick<
      VerificationService,
      'create' | 'markRevoked' | 'getFirehoseCursor' | 'updateFirehoseCursor'
    >,
    jetstreamUrl: string,
    verifierIssuersToIndex?: string[],
  ) {
    this.jetstream = new Jetstream({
      endpoint: jetstreamUrl,
      getCursor: () =>
        this.cursor === undefined
          ? undefined
          : Math.max(0, this.cursor - REPLAY_OVERLAP_US),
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

  // @NOTE Both verification mutations are idempotent. Keep the failed write
  // ahead of later commits, even if the socket disconnects during the retry.
  private async persist(cursor: number, write: () => Promise<unknown>) {
    const { signal } = this.jetstream
    let applied = false
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        if (!applied) {
          await write()
          applied = true
        }
        // Jetstream can replay the boundary or send distinct events with
        // the same timestamp. Only the checkpoint, not the write, is monotonic.
        if (this.cursor === undefined || cursor > this.cursor) {
          this.cursor =
            await this.verificationService.updateFirehoseCursor(cursor)
        }
        return
      } catch (err) {
        verificationLogger.error(
          { err, cursor, applied },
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

  private async listen() {
    if (this.jetstream.signal.aborted) return
    this.cursor = (await this.getCursor()) ?? undefined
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
