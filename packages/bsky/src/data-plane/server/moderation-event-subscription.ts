import { setTimeout as sleep } from 'node:timers/promises'
import { SECOND } from '@atproto/common'
import { Client } from '@atproto/lex-client'
import { AtUri, type DidString } from '@atproto/syntax'
import { com, tools } from '../../lexicons/index.js'
import { subLogger as log } from '../../logger.js'
import type { DataPlaneClient } from '../client/index.js'

const PAGE_SIZE = 100
const POLL_INTERVAL = SECOND

const modDefs = tools.ozone.moderation.defs

const EVENT_TYPES = [
  modDefs.modEventTakedown.$type,
  modDefs.modEventReverseTakedown.$type,
  modDefs.modEventTag.$type,
  modDefs.ageAssuranceOverrideEvent.$type,
  modDefs.ageAssurancePurgeEvent.$type,
]

type ModEventView = tools.ozone.moderation.defs.ModEventView

type TakedownDataPlane = Pick<
  DataPlaneClient,
  | 'takedownActor'
  | 'takedownRecord'
  | 'takedownBlob'
  | 'untakedownActor'
  | 'untakedownRecord'
  | 'untakedownBlob'
>

/**
 * Polls the moderation events of an Ozone instance and applies them through
 * the dataplane.
 */
export class ModerationEventSubscription {
  private readonly ac = new AbortController()
  private readonly ozone: Client
  private readonly dataplane: TakedownDataPlane
  private readonly pageSize: number
  private cursor: string | undefined
  // Polls are chained, never concurrent: they share the cursor.
  private polls: Promise<void> = Promise.resolve()
  private running: Promise<void> | undefined

  constructor(opts: {
    ozoneUrl: string
    ozoneAdminPassword: string
    dataplane: TakedownDataPlane
    fetch?: typeof globalThis.fetch
    pageSize?: number
  }) {
    const {
      ozoneUrl,
      ozoneAdminPassword,
      dataplane,
      fetch,
      pageSize = PAGE_SIZE,
    } = opts
    this.pageSize = pageSize
    const credentials = Buffer.from(`admin:${ozoneAdminPassword}`)
    this.ozone = new Client(
      {
        service: ozoneUrl,
        headers: { authorization: `Basic ${credentials.toString('base64')}` },
        fetch,
      },
      { strictResponseProcessing: false },
    )
    this.dataplane = dataplane
  }

  start() {
    this.ac.signal.throwIfAborted()
    this.running ??= this.run()
  }

  /**
   * Applies every event that Ozone has when called. Intended for tests/dev.
   */
  async processAll() {
    if (this.ac.signal.aborted) return
    await this.poll()
  }

  async destroy() {
    this.ac.abort()
    await this.running
    await this.polls
  }

  async [Symbol.asyncDispose]() {
    await this.destroy()
  }

  private async run() {
    const { signal } = this.ac
    while (!signal.aborted) {
      try {
        await this.poll()
      } catch (err) {
        if (!signal.aborted)
          log.error({ err }, 'error polling moderation events')
      }
      await sleep(POLL_INTERVAL, undefined, { signal }).catch(() => {})
    }
  }

  private poll(): Promise<void> {
    const next = this.polls.then(() => this.pollUntilCaughtUp())
    this.polls = next.catch(() => {})
    return next
  }

  private async pollUntilCaughtUp() {
    const { signal } = this.ac
    let page: tools.ozone.moderation.queryEvents.$OutputBody
    do {
      page = await this.ozone.call(
        tools.ozone.moderation.queryEvents,
        {
          types: EVENT_TYPES,
          sortDirection: 'asc',
          limit: this.pageSize,
          cursor: this.cursor,
        },
        { signal },
      )
      for (const event of page.events) {
        await this.apply(event)
      }
      // @NOTE A page without events has no cursor.
      if (page.cursor) this.cursor = page.cursor
    } while (page.events.length === this.pageSize)
  }

  private async apply({ id, event, subject, subjectBlobCids }: ModEventView) {
    const did = subjectDid(subject)
    if (modDefs.modEventTakedown.$isTypeOf(event)) {
      const ref = `BSKY-${event.durationInHours ? 'SUSPEND' : 'TAKEDOWN'}-${id}`
      if (com.atproto.admin.defs.repoRef.$isTypeOf(subject)) {
        await this.dataplane.takedownActor({ did: subject.did, ref })
      } else if (com.atproto.repo.strongRef.$isTypeOf(subject)) {
        await this.dataplane.takedownRecord({ recordUri: subject.uri, ref })
      }
      if (did) {
        for (const cid of subjectBlobCids) {
          await this.dataplane.takedownBlob({ did, cid, ref })
        }
      }
    } else if (modDefs.modEventReverseTakedown.$isTypeOf(event)) {
      if (com.atproto.admin.defs.repoRef.$isTypeOf(subject)) {
        await this.dataplane.untakedownActor({ did: subject.did })
      } else if (com.atproto.repo.strongRef.$isTypeOf(subject)) {
        await this.dataplane.untakedownRecord({ recordUri: subject.uri })
      }
      if (did) {
        for (const cid of subjectBlobCids) {
          await this.dataplane.untakedownBlob({ did, cid })
        }
      }
    } else if (modDefs.modEventTag.$isTypeOf(event)) {
      // @TODO Not applied: the local dataplane doesn't store moderation tags
      // (getTagsForSubjects returns none). Apply them if tests or dev-env need
      // them.
    } else if (modDefs.ageAssuranceOverrideEvent.$isTypeOf(event)) {
      // @TODO Not applied: the local dataplane can't override an actor's age
      // assurance. Apply it if tests or dev-env need it.
    } else if (modDefs.ageAssurancePurgeEvent.$isTypeOf(event)) {
      // @TODO Not applied: the local dataplane can't purge an actor's age
      // assurance. Apply it if tests or dev-env need it.
    }
  }
}

function subjectDid(subject: ModEventView['subject']): DidString | undefined {
  if (com.atproto.admin.defs.repoRef.$isTypeOf(subject)) return subject.did
  if (com.atproto.repo.strongRef.$isTypeOf(subject)) {
    return new AtUri(subject.uri).authorDid
  }
  return undefined
}
