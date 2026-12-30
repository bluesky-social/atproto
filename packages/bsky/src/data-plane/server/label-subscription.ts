import { setTimeout as sleep } from 'node:timers/promises'
import {
  SECOND,
  allFulfilled,
  cborEncode,
  getServiceEndpoint,
  getVerificationMaterial,
} from '@atproto/common'
import { verifySignature } from '@atproto/crypto'
import { type IdResolver, getDidKeyFromMultibase } from '@atproto/identity'
import { xrpcSubscribe } from '@atproto/lex-rpc/subscription'
import { com } from '../../lexicons/index.js'
import { labelerLogger as log } from '../../logger.js'
import type { Database } from './db/index.js'
import { excluded } from './db/util.js'

const REFRESH_INTERVAL = 10 * SECOND
const RETRY_INTERVAL = SECOND

const { subscribeLabels } = com.atproto.label

type Label = com.atproto.label.defs.Label

type Labeler = { endpoint: string; key: string }

/**
 * Stores the labels of every labeler that the dataplane indexed, from each
 * one's `com.atproto.label.subscribeLabels`.
 */
export class LabelSubscription {
  private readonly ac = new AbortController()
  private readonly db: Database
  private readonly idResolver: IdResolver
  private readonly streams = new Map<string, LabelerStream>()
  // Refreshes are chained, never concurrent: they share the streams.
  private refreshes: Promise<void> = Promise.resolve()
  private running: Promise<void> | undefined

  constructor(opts: { db: Database; idResolver: IdResolver }) {
    this.db = opts.db
    this.idResolver = opts.idResolver
  }

  get destroyed() {
    return this.ac.signal.aborted
  }

  start() {
    this.ac.signal.throwIfAborted()
    this.running ??= this.run()
  }

  /**
   * Subscribes to the labelers indexed when called, then waits for the labels
   * of each labeler in `targets` to be stored up to the given `seq`. Intended
   * for tests/dev.
   */
  async processAll(targets: Record<string, number | null>, timeout = 5000) {
    if (this.ac.signal.aborted) return
    await this.refresh()
    for (const [did, seq] of Object.entries(targets)) {
      if (seq === null) continue
      const stream = this.streams.get(did)
      if (!stream) throw new Error(`Not subscribed to the labels of ${did}`)
      await stream.waitFor(seq, timeout)
    }
  }

  async destroy() {
    this.ac.abort()
    await this.running
    await this.refreshes
    await allFulfilled(Array.from(this.streams.values(), (s) => s.destroy()))
  }

  async [Symbol.asyncDispose]() {
    await this.destroy()
  }

  private async run() {
    const { signal } = this.ac
    while (!signal.aborted) {
      try {
        await this.refresh()
      } catch (err) {
        if (!signal.aborted) log.error({ err }, 'error refreshing labelers')
      }
      await sleep(REFRESH_INTERVAL, undefined, { signal }).catch(() => {})
    }
  }

  private refresh(): Promise<void> {
    const next = this.refreshes.then(() => this.refreshStreams())
    this.refreshes = next.catch(() => {})
    return next
  }

  private async refreshStreams() {
    const rows = await this.db.db
      .selectFrom('labeler')
      .select('creator')
      .distinct()
      .execute()
    const dids = new Set(rows.map((row) => row.creator))
    for (const [did, stream] of this.streams) {
      if (dids.has(did)) continue
      this.streams.delete(did)
      await stream.destroy()
    }
    for (const did of dids) {
      if (this.ac.signal.aborted) return
      if (this.streams.has(did)) continue
      // @NOTE A labeler without an endpoint or key is retried on each refresh.
      const labeler = await this.resolveLabeler(did)
      if (!labeler) continue
      const stream = new LabelerStream({
        did,
        labeler,
        db: this.db,
        resolveLabeler: () => this.resolveLabeler(did, true),
      })
      this.streams.set(did, stream)
      stream.start()
    }
  }

  private async resolveLabeler(
    did: string,
    forceRefresh = false,
  ): Promise<Labeler | undefined> {
    try {
      const doc = await this.idResolver.did.resolve(did, forceRefresh)
      if (!doc) return undefined
      const endpoint = getServiceEndpoint(doc, {
        id: '#atproto_labeler',
        type: 'AtprotoLabeler',
      })
      const material = getVerificationMaterial(doc, 'atproto_label')
      const key = material && getDidKeyFromMultibase(material)
      return endpoint && key ? { endpoint, key } : undefined
    } catch (err) {
      log.warn({ err, did }, 'could not resolve labeler')
      return undefined
    }
  }
}

class LabelerStream {
  private readonly ac = new AbortController()
  private readonly did: string
  private readonly endpoint: string
  private key: string
  private readonly db: Database
  private readonly resolveLabeler: () => Promise<Labeler | undefined>
  private cursor = 0
  private running: Promise<void> | undefined

  constructor(opts: {
    did: string
    labeler: Labeler
    db: Database
    resolveLabeler: () => Promise<Labeler | undefined>
  }) {
    this.did = opts.did
    this.endpoint = opts.labeler.endpoint
    this.key = opts.labeler.key
    this.db = opts.db
    this.resolveLabeler = opts.resolveLabeler
  }

  start() {
    this.running ??= this.run()
  }

  async waitFor(seq: number, timeout: number) {
    const { signal } = this.ac
    const start = Date.now()
    while (this.cursor < seq && !signal.aborted) {
      if (Date.now() - start > timeout) {
        throw new Error(
          `Labels of ${this.did} were not processed within ${timeout}ms`,
        )
      }
      await sleep(5, undefined, { signal }).catch(() => {})
    }
  }

  async destroy() {
    this.ac.abort()
    await this.running
  }

  private async run() {
    const { signal } = this.ac
    while (!signal.aborted) {
      try {
        const messages = xrpcSubscribe(this.endpoint, subscribeLabels, {
          params: () => ({ cursor: this.cursor }),
          signal,
          onMessageError: (err) => {
            log.warn({ err, did: this.did }, 'skipped an invalid label message')
          },
        })
        for await (const message of messages) {
          if (subscribeLabels.labels.$isTypeOf(message)) {
            for (const label of message.labels) await this.store(label)
            this.cursor = message.seq
          } else if (subscribeLabels.info.$isTypeOf(message)) {
            log.info({ did: this.did, info: message }, 'label stream info')
          }
        }
      } catch (err) {
        if (signal.aborted) return
        log.error({ err, did: this.did }, 'label subscription failed')
      }
      await sleep(RETRY_INTERVAL, undefined, { signal }).catch(() => {})
    }
  }

  private async store(label: Label) {
    if (label.src !== this.did || !(await this.verify(label))) {
      log.warn(
        { did: this.did, label },
        'skipped a label its labeler did not sign',
      )
      return
    }
    const { db } = this.db
    await db
      .insertInto('label')
      .values({
        src: label.src,
        uri: label.uri,
        cid: label.cid ?? '',
        val: label.val,
        neg: label.neg === true,
        cts: label.cts,
        exp: label.exp ?? null,
      })
      .onConflict((oc) =>
        oc.columns(['src', 'uri', 'cid', 'val']).doUpdateSet({
          neg: excluded(db, 'neg'),
          cts: excluded(db, 'cts'),
          exp: excluded(db, 'exp'),
        }),
      )
      .execute()
  }

  private async verify({ sig, ...unsigned }: Label): Promise<boolean> {
    if (!sig) return false
    const bytes = cborEncode(unsigned)
    if (await isSignedBy(this.key, bytes, sig)) return true
    // @NOTE The labeler may have rotated its key since it was resolved.
    const labeler = await this.resolveLabeler()
    if (!labeler || labeler.key === this.key) return false
    this.key = labeler.key
    return isSignedBy(labeler.key, bytes, sig)
  }
}

async function isSignedBy(key: string, bytes: Uint8Array, sig: Uint8Array) {
  return verifySignature(key, bytes, sig).catch(() => false)
}
