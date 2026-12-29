import {
  type DidString,
  isDidString,
  isRecordKeyString,
} from '@atproto/lex-schema'
import { CloseCode, CloseError, websocket } from '@atproto/ws-client'

type JetstreamRecord = Record<string, unknown>
type OnCreateCallback<T extends JetstreamRecord> = (
  e: CommitCreateEvent<T>,
) => Promise<void>

export type JetstreamOptions = {
  endpoint: string
  /**
   * The record collections that you want to receive updates for.
   * Leave this empty to receive updates for all record collections.
   */
  wantedCollections?: string[]
  /**
   * The DIDs that you want to receive updates for.
   * Leave this empty to receive updates for all DIDs.
   */
  wantedDids?: string[]

  /** Overrides the endpoint cursor on every dial. Return undefined to start live. */
  getCursor?: () => number | undefined
}
export type EventBase = {
  did: DidString
  time_us: number
  // @TODO: Limited to just commit events for now
  kind: 'commit'
}
export type CommitBase = {
  collection: string
  rkey: string
  cid: string
}
export interface CommitCreateEvent<
  RecordType extends JetstreamRecord,
> extends EventBase {
  kind: 'commit'
  commit: {
    operation: 'create'
    record: RecordType
  } & CommitBase
}

export interface CommitDeleteEvent extends EventBase {
  kind: 'commit'
  commit: {
    operation: 'delete'
  } & CommitBase
}

// The abort reason close() uses. Any abort closes the socket politely; a
// `CloseError` rather than a bare sentinel because the reason picks the close
// code sent to the peer — a CloseError names its own (1000 here), anything else
// defaults to 1000 anyway, so this spells the intent out. Its identity is also
// how start() tells our own shutdown from a real failure.
const STOPPED = new CloseError(CloseCode.Normal, 'jetstream stopped', true)

export class Jetstream {
  public url: URL
  readonly #abort = new AbortController()
  /** The `start()` run in flight, so `close()` can await its unwind. */
  #running?: Promise<void>
  readonly #getCursor?: JetstreamOptions['getCursor']

  constructor(opts: JetstreamOptions) {
    this.url = new URL(opts.endpoint)
    if (opts.getCursor) this.url.searchParams.delete('cursor')
    opts.wantedCollections?.forEach((collection) => {
      this.url.searchParams.append('wantedCollections', collection)
    })
    opts.wantedDids?.forEach((did) => {
      this.url.searchParams.append('wantedDids', did)
    })
    this.#getCursor = opts.getCursor
  }

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  async start(options: {
    onCreate?: Record<string, OnCreateCallback<any>>
    onDelete?: Record<string, (e: CommitDeleteEvent) => Promise<void>>
  }) {
    // Retained so close() resolves only once the stream has unwound, and with it
    // the connection. Swallows its own outcome: a caller awaiting close() is
    // asking about shutdown, not about how the stream ended — that's what the
    // promise start() returns is for.
    const running = this.#consume(options)
    this.#running = running.catch(() => {})
    return running
  }

  async #consume(options: {
    onCreate?: Record<string, OnCreateCallback<any>>
    onDelete?: Record<string, (e: CommitDeleteEvent) => Promise<void>>
  }) {
    const ws = websocket(
      () => {
        const cursor = this.#getCursor?.()
        if (cursor === undefined) return this.url
        const url = new URL(this.url)
        url.searchParams.set('cursor', String(cursor))
        return url
      },
      { dataMode: 'text', signal: this.#abort.signal },
    )

    try {
      for await (const message of ws) {
        const parsedMessage = JSON.parse(message)
        if (parsedMessage.kind === 'commit') {
          const { collection, operation, rkey } = parsedMessage.commit || {}
          if (
            !isDidString(parsedMessage.did) ||
            !isRecordKeyString(rkey) ||
            typeof collection !== 'string' ||
            !Number.isSafeInteger(parsedMessage.time_us) ||
            parsedMessage.time_us <= 0
          ) {
            continue
          }

          // @NOTE The iterator controls both backpressure and redial. Finish
          // this commit before pulling another message or resolving a new URL.
          if (operation === 'create') {
            await options.onCreate?.[collection]?.(
              parsedMessage as CommitCreateEvent<
                typeof parsedMessage.commit.record
              >,
            )
          } else if (operation === 'delete') {
            await options.onDelete?.[collection]?.(
              parsedMessage as CommitDeleteEvent,
            )
          }
        }
      }
    } catch (err) {
      // Our own close() is not a failure; anything else is.
      if (err !== STOPPED) throw err
    }
  }

  /**
   * Ends the stream and closes the connection, resolving once it has closed: the
   * abort tears the socket down, and the stream's own unwind is what tells us
   * that finished. A close() before start() is an inert no-op.
   */
  async close() {
    this.#abort.abort(STOPPED)
    await this.#running
  }
}
