import { describe, expect } from 'vitest'
import {
  type ComAtprotoLabelDefs,
  ComAtprotoLabelSubscribeLabels,
  ids,
  lexicons,
} from '@atproto/api'
import { cborEncode } from '@atproto/common'
import { Secp256k1Keypair, verifySignature } from '@atproto/crypto'
import { EXAMPLE_LABELER } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { currentDatetimeString } from '@atproto/lex'
import type { AtUriString, DidString } from '@atproto/lex'
import { Subscription } from '@atproto/xrpc-server'
import { ModerationService } from '../src/mod-service/index.js'
import { getSigningKeyId } from '../src/util.js'

// @NOTE auto: enables wildcards before the first hook, which disables them
// around the tests of "wildcard queries disabled".
const it = networkTest.extend(
  'labels',
  { scope: 'file', auto: true },
  async ({ network }): Promise<ComAtprotoLabelDefs.Label[]> => {
    expect(network.ozone.ctx.cfg.service.labelQueryWildcardsEnabled).toBe(false)
    network.ozone.ctx.cfg.service.labelQueryWildcardsEnabled = true

    const toCreate = [
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'did:example:blah' as DidString,
        val: 'spam',
        cts: currentDatetimeString(),
      },
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'did:example:blah' as DidString,
        val: 'impersonation',
        cts: currentDatetimeString(),
      },
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'at://did:example:blah/app.bsky.feed.post/1234abcde' as AtUriString,
        val: 'spam',
        cts: currentDatetimeString(),
      },
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'at://did:example:blah/app.bsky.feed.post/1234abcfg' as AtUriString,
        val: 'spam',
        cts: currentDatetimeString(),
      },
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'at://did:example:blah/app.bsky.actor.profile/self' as AtUriString,
        val: 'spam',
        cts: currentDatetimeString(),
      },
      {
        src: EXAMPLE_LABELER as DidString,
        uri: 'did:example:thing' as DidString,
        val: 'spam',
        cts: currentDatetimeString(),
      },
    ]

    const modService = network.ozone.ctx.modService(network.ozone.ctx.db)
    return modService.createLabels(toCreate)
  },
)

describe('ozone query labels', () => {
  describe('wildcard queries disabled', () => {
    it.beforeEach(({ network }) => {
      network.ozone.ctx.cfg.service.labelQueryWildcardsEnabled = false
    })

    it.afterEach(({ network }) => {
      network.ozone.ctx.cfg.service.labelQueryWildcardsEnabled = true
    })

    it.for([
      { uriPatterns: ['*'] },
      { uriPatterns: ['at://did:example:blah*'] },
      { uriPatterns: ['did:example:blah', 'at://did:example:blah*'] },
      { uriPatterns: ['did:example:blah', '*'] },
    ])(
      'rejects wildcard patterns: $uriPatterns',
      async ({ uriPatterns }, { network }) => {
        const agent = network.ozone.getAgent()
        await expect(
          agent.api.com.atproto.label.queryLabels({ uriPatterns }),
        ).rejects.toMatchObject({
          status: 400,
          error: 'InvalidRequest',
          message: 'Support for wildcard label queries is temporarily disabled',
        })
      },
    )

    it('keeps exact matching, source and cursor filters available', async ({
      network,
      labels,
    }) => {
      const agent = network.ozone.getAgent()
      const params = {
        uriPatterns: ['at://did:example:blah/app.bsky.feed.post/1234abcde'],
        sources: [EXAMPLE_LABELER],
        limit: 1,
      }
      const first = await agent.api.com.atproto.label.queryLabels(params)
      const second = await agent.api.com.atproto.label.queryLabels({
        ...params,
        cursor: first.data.cursor,
      })
      expect(first.data.labels).toEqual([labels[2]])
      expect(second.data.labels).toEqual([])
      const otherSource = await agent.api.com.atproto.label.queryLabels({
        ...params,
        sources: ['did:example:other-labeler'],
      })
      expect(otherSource.data.labels).toEqual([])
    })
  })

  it('returns all labels', async ({ network, labels }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['*'],
    })
    expect(res.data.labels).toEqual(labels)
  })

  it('returns all labels even when an additional pattern is supplied', async ({
    network,
    labels,
  }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['*', 'did:example:blah'],
    })
    expect(res.data.labels).toEqual(labels)
  })

  it('returns all labels that match an exact uri pattern', async ({
    network,
    labels,
  }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['did:example:blah'],
    })
    expect(res.data.labels).toEqual(labels.slice(0, 2))
  })

  it('returns all labels that match one of multiple exact uris', async ({
    network,
    labels,
  }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: [
        'at://did:example:blah/app.bsky.feed.post/1234abcfg',
        'at://did:example:blah/app.bsky.actor.profile/self',
      ],
    })
    expect(res.data.labels).toEqual(labels.slice(3, 5))
  })

  it('returns all labels that match one of multiple uris, exact & glob', async ({
    network,
    labels,
  }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['at://did:example:blah/app.bsky*', 'did:example:blah'],
    })
    expect(res.data.labels).toEqual(labels.slice(0, 5))
  })

  it('paginates', async ({ network, labels }) => {
    const agent = network.ozone.getAgent()
    const res1 = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['at://did:example:blah/app.bsky*', 'did:example:blah'],
      limit: 3,
    })
    const res2 = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['at://did:example:blah/app.bsky*', 'did:example:blah'],
      limit: 3,
      cursor: res1.data.cursor,
    })

    expect([...res1.data.labels, ...res2.data.labels]).toEqual(
      labels.slice(0, 5),
    )
  })

  it('returns validly signed labels', async ({ network }) => {
    const agent = network.ozone.getAgent()
    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['*'],
    })
    const signingKey = network.ozone.ctx.signingKey.did()
    for (const label of res.data.labels) {
      const { sig, ...rest } = label
      if (!sig) {
        throw new Error('Missing signature')
      }
      const encodedLabel = cborEncode(rest)
      const isValid = await verifySignature(signingKey, encodedLabel, sig)
      expect(isValid).toBe(true)
    }
  })

  it('resigns labels if the signingKey changes', async ({ network }) => {
    const agent = network.ozone.getAgent()
    // mock changing the signing key for the service
    const ctx = network.ozone.ctx
    const origModServiceFn = ctx.modService

    const modSrvc = ctx.modService(ctx.db)
    const newSigningKey = await Secp256k1Keypair.create()
    const newSigningKeyId = await getSigningKeyId(ctx.db, newSigningKey.did())
    ctx.devOverride({
      // @ts-ignore
      modService: ModerationService.creator(
        newSigningKey,
        newSigningKeyId,
        ctx.cfg,
        // @ts-ignore
        modSrvc.backgroundQueue,
        ctx.idResolver,
        // @ts-ignore
        modSrvc.eventPusher,
        modSrvc.appviewClient,
        ctx.serviceAuthHeaders,
        ctx.strikeService,
      ),
    })

    const res = await agent.api.com.atproto.label.queryLabels({
      uriPatterns: ['*'],
    })
    for (const label of res.data.labels) {
      const { sig, ...rest } = label
      if (!sig) {
        throw new Error('Missing signature')
      }
      const encodedLabel = cborEncode(rest)
      const isValid = await verifySignature(
        newSigningKey.did(),
        encodedLabel,
        sig,
      )
      expect(isValid).toBe(true)
    }

    await network.ozone.processAll()

    const fromDb = await ctx.db.db.selectFrom('label').selectAll().execute()
    expect(fromDb.every((row) => row.signingKeyId === newSigningKeyId)).toBe(
      true,
    )

    ctx.devOverride({
      modService: origModServiceFn,
    })
  })

  describe('subscribeLabels', () => {
    it('streams all labels from initial cursor.', async ({
      network,
      labels,
    }) => {
      const agent = network.ozone.getAgent()
      const ac = new AbortController()
      // A sentinel rather than DisconnectError: aborting a subscription now
      // rejects the iterator with whatever reason it was given, so the test needs
      // its own marker to tell a deliberate stop from a real failure.
      // DisconnectError means nothing to a client — it's how a *server* route ends
      // a stream it serves.
      const doneReason = new Error('caught up with the label stream')
      let doneTimer: NodeJS.Timeout
      const resetDoneTimer = () => {
        clearTimeout(doneTimer)
        doneTimer = setTimeout(() => ac.abort(doneReason), 100)
      }
      const sub = new Subscription({
        signal: ac.signal,
        service: agent.service.origin.replace('http://', 'ws://'),
        method: ids.ComAtprotoLabelSubscribeLabels,
        getParams() {
          return { cursor: 0 }
        },
        validate(obj) {
          return lexicons.assertValidXrpcMessage<ComAtprotoLabelSubscribeLabels.Labels>(
            ids.ComAtprotoLabelSubscribeLabels,
            obj,
          )
        },
      })
      const streamedLabels: ComAtprotoLabelDefs.Label[] = []
      try {
        for await (const message of sub) {
          resetDoneTimer()
          if (ComAtprotoLabelSubscribeLabels.isLabels(message)) {
            for (const label of message.labels) {
              // sigs are currently parsed as a Buffer which is a Uint8Array under the hood, but fails our equality test so we cast to Uint8Array
              streamedLabels.push({
                ...label,
                sig: label.sig ? new Uint8Array(label.sig) : undefined,
              })
            }
          }
        }
      } catch (err) {
        // Our own timer-driven stop is the expected way out; anything else is a
        // genuine failure and must not be swallowed.
        if (err !== doneReason) throw err
      }
      expect(streamedLabels).toEqual(labels)
    })
  })
})
