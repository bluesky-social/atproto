import { assert, describe, expect, vi } from 'vitest'
import {
  ChatBskyConvoDefs,
  ComAtprotoModerationDefs,
  ToolsOzoneModerationDefs,
  type ToolsOzoneModerationEmitEvent,
  ids,
} from '@atproto/api'
import { HOUR, wait } from '@atproto/common'
import type { RecordRef } from '@atproto/dev-env'
import { AtUri, type UriString } from '@atproto/syntax'
import type { ImageInvalidator } from '../src/image-invalidator.js'
import { EventReverser } from '../src/index.js'
import { TAKEDOWN_LABEL } from '../src/mod-service/index.js'
import type { VideoInvalidator } from '../src/video-invalidator.js'
import { postsTest } from './_fixtures.js'
import { forSnapshot, identity } from './_util.js'

const repoSubject = (did: string) => ({
  $type: 'com.atproto.admin.defs#repoRef',
  did,
})

const recordSubject = (ref: RecordRef) => ({
  $type: 'com.atproto.repo.strongRef',
  uri: ref.uriStr,
  cid: ref.cidStr,
})

const it = postsTest
  .extend(
    'mockInvalidator',
    { scope: 'file' },
    async () => new MockInvalidator(),
  )
  .extend(
    'mockVideoInvalidator',
    { scope: 'file' },
    async () => new MockVideoInvalidator(),
  )
  .extend(
    'networkOptions',
    { scope: 'file' },
    async ({ mockInvalidator, mockVideoInvalidator }) => ({
      ozone: {
        imgInvalidator: mockInvalidator,
        videoInvalidator: mockVideoInvalidator,
        cdnPaths: ['/path1/%s/%s', '/path2/%s/%s'],
      },
    }),
  )
  .extend('moderation', { scope: 'file' }, async ({ network }) => {
    const { ozone } = network
    const agent = network.ozone.getAgent()
    const modClient = network.ozone.getModClient()

    const getLabel = async (uri: UriString, val: string, neg = false) => {
      return ozone.ctx.db.db
        .selectFrom('label')
        .selectAll()
        .where('uri', '=', uri)
        .where('val', '=', val)
        .where('neg', '=', neg)
        .executeTakeFirst()
    }

    async function emitLabelEvent(
      opts: Partial<ToolsOzoneModerationEmitEvent.InputSchema> & {
        subject: ToolsOzoneModerationEmitEvent.InputSchema['subject']
        createLabelVals: ToolsOzoneModerationDefs.ModEventLabel['createLabelVals']
        negateLabelVals: ToolsOzoneModerationDefs.ModEventLabel['negateLabelVals']
        durationInHours?: ToolsOzoneModerationDefs.ModEventLabel['durationInHours']
      },
    ) {
      const { createLabelVals, negateLabelVals, durationInHours } = opts
      const event = await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventLabel',
          createLabelVals,
          negateLabelVals,
          durationInHours,
        },
        createdBy: 'did:example:admin',
        reason: 'Y',
        ...opts,
      })
      return event
    }

    async function reverse(
      opts: Partial<ToolsOzoneModerationEmitEvent.InputSchema> & {
        subject: ToolsOzoneModerationEmitEvent.InputSchema['subject']
      },
    ) {
      await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventReverseTakedown',
        },
        createdBy: 'did:example:admin',
        reason: 'Y',
        ...opts,
      })
    }

    async function getRecordLabels(uri: string) {
      const result = await agent.tools.ozone.moderation.getRecord(
        { uri },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetRecord,
          ),
        },
      )
      const labels = result.data.labels ?? []
      return labels.map((l) => l.val)
    }

    async function getRepo(did: string) {
      const result = await agent.tools.ozone.moderation.getRepo(
        { did },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetRepo,
          ),
        },
      )
      return result.data
    }

    async function getRepoLabels(did: string) {
      const result = await getRepo(did)
      const labels = result.labels ?? []
      return labels.map((l) => l.val)
    }

    return {
      getLabel,
      emitLabelEvent,
      reverse,
      getRecordLabels,
      getRepo,
      getRepoLabels,
    }
  })
  // Takes down a blob of carol's first post, once its image is cached.
  .extend('blobTakedown', { scope: 'file' }, async ({ network, sc }) => {
    const modClient = network.ozone.getModClient()
    const { ctx } = network.bsky
    const post = sc.posts[sc.dids.carol][0]
    const blob = post.images[1]
    const imageUri = ctx.views.imgUriBuilder
      .getPresetUri('feed_thumbnail', sc.dids.carol, blob.image.ref.toString())
      .replace(ctx.cfg.publicUrl || '', network.bsky.url)
    // Warm image server cache. Its entry is written alongside the response, and
    // can land after it.
    await (await fetch(imageUri)).arrayBuffer()
    await wait(5) // usually enough for it to land, sparing a miss
    await vi.waitFor(
      async () => {
        const cached = await fetch(imageUri)
        await cached.arrayBuffer() // flush response
        expect(cached.headers.get('x-cache')).toEqual('hit')
      },
      { timeout: 10_000 },
    )
    await modClient.performTakedown({
      subject: recordSubject(post.ref),
      subjectBlobCids: [blob.image.ref.toString()],
    })
    await network.processAll()
    return { post, blob, imageUri }
  })

describe('moderation', () => {
  describe('reporting', () => {
    it('creates reports of a repo.', async ({ sc }) => {
      const reportA = await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: repoSubject(sc.dids.bob),
        reportedBy: sc.dids.alice,
      })
      const reportB = await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONOTHER,
        reason: 'impersonation',
        subject: repoSubject(sc.dids.bob),
        reportedBy: sc.dids.carol,
      })
      expect(forSnapshot([reportA, reportB])).toMatchSnapshot()
    })

    it("allows reporting a repo that doesn't exist.", async ({ sc }) => {
      const promise = sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: repoSubject('did:plc:unknown'),
        reportedBy: sc.dids.alice,
      })
      await expect(promise).resolves.toBeDefined()
    })

    it('creates reports of a record.', async ({ sc }) => {
      const postA = sc.posts[sc.dids.bob][0].ref
      const postB = sc.posts[sc.dids.bob][1].ref
      const reportA = await sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: recordSubject(postA),
      })
      const reportB = await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONOTHER,
        reason: 'defamation',
        subject: recordSubject(postB),
        reportedBy: sc.dids.carol,
      })
      expect(forSnapshot([reportA, reportB])).toMatchSnapshot()
    })

    it("allows reporting a record that doesn't exist.", async ({ sc }) => {
      const postA = sc.posts[sc.dids.bob][0].ref
      const postB = sc.posts[sc.dids.bob][1].ref
      const postUriBad = new AtUri(postA.uriStr)
      postUriBad.rkey = 'badrkey'

      const promiseA = sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: postUriBad.toString(),
          cid: postA.cidStr,
        },
        reportedBy: sc.dids.alice,
      })
      await expect(promiseA).resolves.toBeDefined()

      const promiseB = sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONOTHER,
        reason: 'defamation',
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: postB.uri.toString(),
          cid: postA.cidStr, // bad cid
        },
        reportedBy: sc.dids.carol,
      })
      await expect(promiseB).resolves.toBeDefined()
    })

    it('creates reports of a DM chat.', async ({ network, sc }) => {
      const { ozone } = network
      const messageId1 = 'testmessageid1'
      const messageId2 = 'testmessageid2'
      const reportA = await sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        // @ts-expect-error "chat.bsky.convo.defs#messageRef" is not spec'd as subject
        subject: identity<ChatBskyConvoDefs.MessageRef>({
          $type: 'chat.bsky.convo.defs#messageRef',
          did: sc.dids.carol,
          messageId: messageId1,
          convoId: 'testconvoid1',
        }),
      })
      const reportB = await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONOTHER,
        reason: 'defamation',
        // @ts-expect-error "chat.bsky.convo.defs#messageRef" is not spec'd as subject
        subject: identity<ChatBskyConvoDefs.MessageRef>({
          $type: 'chat.bsky.convo.defs#messageRef',
          did: sc.dids.carol,
          messageId: messageId2,
          // @ts-expect-error convoId intentionally missing, restore once this behavior is deprecated
          convoId: undefined,
        }),
      })
      expect(forSnapshot([reportA, reportB])).toMatchSnapshot()
      const events = await ozone.ctx.db.db
        .selectFrom('moderation_event')
        .selectAll()
        .where('subjectMessageId', 'in', [messageId1, messageId2])
        .where('action', '=', 'tools.ozone.moderation.defs#modEventReport')
        .execute()
      expect(events.length).toBe(2)
      expect(
        events.every(
          (row) => row.subjectType === 'chat.bsky.convo.defs#messageRef',
        ),
      ).toBe(true)
    })

    it('creates reports of convo', async ({ sc }) => {
      const convoId1 = 'convoId1'
      const convoId2 = 'convoId2'
      const reportA = await sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'chat.bsky.convo.defs#convoRef',
          did: sc.dids.carol,
          convoId: convoId1,
        },
      })
      const reportB = await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONOTHER,
        reason: 'defamation',
        subject: {
          $type: 'chat.bsky.convo.defs#convoRef',
          did: sc.dids.carol,
          convoId: convoId2,
        },
      })

      // Verify reportA
      expect(reportA.subject.$type).toBe('chat.bsky.convo.defs#convoRef')
      expect(ChatBskyConvoDefs.isConvoRef(reportA.subject)).toBe(true)
      if (ChatBskyConvoDefs.isConvoRef(reportA.subject)) {
        expect(reportA.subject.convoId).toBe(convoId1)
        expect(reportA.subject.did).toBe(sc.dids.carol)
      }
      expect(reportA.reasonType).toBe(ComAtprotoModerationDefs.REASONSPAM)
      expect(reportA.reportedBy).toBe(sc.dids.alice)
      expect(reportA.id).toBeGreaterThan(0)

      // Verify reportB
      expect(reportB.subject.$type).toBe('chat.bsky.convo.defs#convoRef')
      expect(ChatBskyConvoDefs.isConvoRef(reportB.subject)).toBe(true)
      if (ChatBskyConvoDefs.isConvoRef(reportB.subject)) {
        expect(reportB.subject.convoId).toBe(convoId2)
        expect(reportB.subject.did).toBe(sc.dids.carol)
      }
      expect(reportB.reasonType).toBe(ComAtprotoModerationDefs.REASONOTHER)
      expect(reportB.reason).toBe('defamation')
      expect(reportB.reportedBy).toBe(sc.dids.carol)
      expect(reportB.id).toBeGreaterThan(reportA.id)
    })
  })

  describe('actioning', () => {
    it('resolves reports on repos and records.', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      const post = sc.posts[sc.dids.bob][1].ref

      await Promise.all([
        sc.createReport({
          reasonType: ComAtprotoModerationDefs.REASONSPAM,
          subject: repoSubject(sc.dids.bob),
          reportedBy: sc.dids.alice,
        }),
        sc.createReport({
          reasonType: ComAtprotoModerationDefs.REASONOTHER,
          reason: 'defamation',
          subject: recordSubject(post),
          reportedBy: sc.dids.carol,
        }),
      ])

      await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
      })

      const moderationStatusOnBobsAccount = await modClient.queryStatuses({
        subject: sc.dids.bob,
      })

      // Validate that subject status is set to review closed and takendown flag is on
      expect(moderationStatusOnBobsAccount.subjectStatuses[0]).toMatchObject({
        reviewState: ToolsOzoneModerationDefs.REVIEWCLOSED,
        takendown: true,
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })

      // Cleanup
      await modClient.performReverseTakedown({
        subject: repoSubject(sc.dids.bob),
      })
    })

    it('supports escalating a subject', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      const alicesPostRef = sc.posts[sc.dids.alice][0].ref
      const alicesPostSubject = {
        $type: 'com.atproto.repo.strongRef',
        uri: alicesPostRef.uri.toString(),
        cid: alicesPostRef.cid.toString(),
      }
      await modClient.emitEvent(
        {
          event: {
            $type: 'tools.ozone.moderation.defs#modEventEscalate',
            comment: 'Y',
          },
          subject: alicesPostSubject,
          createdBy: 'did:example:admin',
        },
        'triage',
      )

      const alicesPostStatus = await modClient.queryStatuses({
        subject: alicesPostRef.uri.toString(),
      })

      expect(alicesPostStatus.subjectStatuses[0]).toMatchObject({
        reviewState: ToolsOzoneModerationDefs.REVIEWESCALATED,
        takendown: false,
        subject: alicesPostSubject,
      })
    })

    it('adds persistent comment on subject through comment event', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const alicesPostRef = sc.posts[sc.dids.alice][0].ref
      const alicesPostSubject = {
        $type: 'com.atproto.repo.strongRef',
        uri: alicesPostRef.uri.toString(),
        cid: alicesPostRef.cid.toString(),
      }
      await modClient.emitEvent(
        {
          event: {
            $type: 'tools.ozone.moderation.defs#modEventComment',
            sticky: true,
            comment: 'This is a persistent note',
          },
          subject: alicesPostSubject,
          createdBy: 'did:example:admin',
        },
        'triage',
      )

      const alicesPostStatus = await modClient.queryStatuses({
        subject: alicesPostRef.uri.toString(),
      })

      expect(alicesPostStatus.subjectStatuses[0].comment).toEqual(
        'This is a persistent note',
      )
    })

    it('reverses status when revert event is triggered.', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const alicesPostRef = sc.posts[sc.dids.alice][0].ref
      const emitModEvent = async (
        event: ToolsOzoneModerationEmitEvent.InputSchema['event'],
        overwrites: Partial<ToolsOzoneModerationEmitEvent.InputSchema> = {},
      ) => {
        const baseAction = {
          subject: {
            $type: 'com.atproto.repo.strongRef',
            uri: alicesPostRef.uriStr,
            cid: alicesPostRef.cidStr,
          },
          createdBy: 'did:example:admin',
        }
        return modClient.emitEvent({
          event,
          ...baseAction,
          ...overwrites,
        })
      }
      // Validate that subject status is marked as escalated
      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventReport',
        reportType: ComAtprotoModerationDefs.REASONSPAM,
      })
      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventReport',
        reportType: ComAtprotoModerationDefs.REASONMISLEADING,
      })
      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventEscalate',
      })
      const alicesPostStatusAfterEscalation = await modClient.queryStatuses({
        subject: alicesPostRef.uriStr,
      })
      expect(
        alicesPostStatusAfterEscalation.subjectStatuses[0].reviewState,
      ).toEqual(ToolsOzoneModerationDefs.REVIEWESCALATED)

      // Validate that subject status is marked as takendown

      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventLabel',
        createLabelVals: ['nsfw'],
        negateLabelVals: [],
      })
      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventTakedown',
      })

      const alicesPostStatusAfterTakedown = await modClient.queryStatuses({
        subject: alicesPostRef.uriStr,
      })
      expect(alicesPostStatusAfterTakedown.subjectStatuses[0]).toMatchObject({
        reviewState: ToolsOzoneModerationDefs.REVIEWCLOSED,
        takendown: true,
      })

      await emitModEvent({
        $type: 'tools.ozone.moderation.defs#modEventReverseTakedown',
      })
      const alicesPostStatusAfterRevert = await modClient.queryStatuses({
        subject: alicesPostRef.uriStr,
      })
      // Validate that after reverting, the status of the subject is reverted to the last status changing event
      expect(alicesPostStatusAfterRevert.subjectStatuses[0]).toMatchObject({
        reviewState: ToolsOzoneModerationDefs.REVIEWCLOSED,
        takendown: false,
      })
      // Validate that after reverting, the last review date of the subject
      // DOES NOT update to the the last status changing event
      expect(
        new Date(
          alicesPostStatusAfterEscalation.subjectStatuses[0]
            .lastReviewedAt as string,
        ) <
          new Date(
            alicesPostStatusAfterRevert.subjectStatuses[0]
              .lastReviewedAt as string,
          ),
      ).toBeTruthy()
    })

    it('negates an existing label.', async ({
      network,
      sc,
      moderation: { emitLabelEvent, getRecordLabels },
    }) => {
      const { ozone } = network
      const { ctx } = ozone
      const post = sc.posts[sc.dids.bob][0].ref
      const bobsPostSubject = {
        $type: 'com.atproto.repo.strongRef',
        uri: post.uriStr,
        cid: post.cidStr,
      }
      const modService = ctx.modService(ctx.db)
      await modService.formatAndCreateLabels(post.uriStr, post.cidStr, {
        create: ['kittens'],
      })
      await emitLabelEvent({
        negateLabelVals: ['kittens'],
        createLabelVals: [],
        subject: bobsPostSubject,
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual([])

      await emitLabelEvent({
        createLabelVals: ['kittens'],
        negateLabelVals: [],
        subject: bobsPostSubject,
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual(['kittens'])
      // Cleanup
      await modService.formatAndCreateLabels(post.uriStr, post.cidStr, {
        negate: ['kittens'],
      })
    })

    it('no-ops when negating an already-negated label and reverses.', async ({
      network,
      sc,
      moderation: { emitLabelEvent, getRecordLabels },
    }) => {
      const { ozone } = network
      const { ctx } = ozone
      const post = sc.posts[sc.dids.bob][0].ref
      const modService = ctx.modService(ctx.db)
      await emitLabelEvent({
        negateLabelVals: ['bears'],
        createLabelVals: [],
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: post.uriStr,
          cid: post.cidStr,
        },
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual([])
      await emitLabelEvent({
        createLabelVals: ['bears'],
        negateLabelVals: [],
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: post.uriStr,
          cid: post.cidStr,
        },
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual(['bears'])
      // Cleanup
      await modService.formatAndCreateLabels(post.uriStr, post.cidStr, {
        negate: ['bears'],
      })
    })

    it('creates non-existing labels and reverses.', async ({
      sc,
      moderation: { emitLabelEvent, getRecordLabels },
    }) => {
      const post = sc.posts[sc.dids.bob][0].ref
      await emitLabelEvent({
        createLabelVals: ['puppies', 'doggies'],
        negateLabelVals: [],
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: post.uriStr,
          cid: post.cidStr,
        },
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual([
        'puppies',
        'doggies',
      ])
      await emitLabelEvent({
        negateLabelVals: ['puppies', 'doggies'],
        createLabelVals: [],
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: post.uriStr,
          cid: post.cidStr,
        },
      })
      await expect(getRecordLabels(post.uriStr)).resolves.toEqual([])
    })

    it('creates labels on a repo and reverses.', async ({
      sc,
      moderation: { emitLabelEvent, getRepoLabels },
    }) => {
      await emitLabelEvent({
        createLabelVals: ['puppies', 'doggies'],
        negateLabelVals: [],
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })
      await expect(getRepoLabels(sc.dids.bob)).resolves.toEqual([
        'puppies',
        'doggies',
      ])
      await emitLabelEvent({
        negateLabelVals: ['puppies', 'doggies'],
        createLabelVals: [],
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })
      await expect(getRepoLabels(sc.dids.bob)).resolves.toEqual([])
    })

    it('creates and negates labels on a repo and reverses.', async ({
      network,
      sc,
      moderation: { emitLabelEvent, getRepoLabels },
    }) => {
      const { ozone } = network
      const { ctx } = ozone
      const modService = ctx.modService(ctx.db)
      await modService.formatAndCreateLabels(sc.dids.bob, null, {
        create: ['kittens'],
      })
      await emitLabelEvent({
        createLabelVals: ['puppies'],
        negateLabelVals: ['kittens'],
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })
      await expect(getRepoLabels(sc.dids.bob)).resolves.toEqual(['puppies'])

      await emitLabelEvent({
        negateLabelVals: ['puppies'],
        createLabelVals: ['kittens'],
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })
      await expect(getRepoLabels(sc.dids.bob)).resolves.toEqual(['kittens'])
    })

    it('creates expiring label', async ({
      sc,
      moderation: { emitLabelEvent, getRepo },
    }) => {
      await emitLabelEvent({
        createLabelVals: ['temp'],
        negateLabelVals: [],
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
        durationInHours: 24,
      })
      const repo = await getRepo(sc.dids.bob)
      // Losely check that the expiry date is set to above 23 hours from now
      expect(
        `${repo?.labels?.[0].exp}` >
          new Date(Date.now() + 23 * HOUR).toISOString(),
      ).toBeTruthy()
    })

    it('does not allow triage moderators to label.', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const attemptLabel = modClient.emitEvent(
        {
          event: {
            $type: 'tools.ozone.moderation.defs#modEventLabel',
            negateLabelVals: ['a'],
            createLabelVals: ['b', 'c'],
          },
          createdBy: 'did:example:moderator',
          reason: 'Y',
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.bob,
          },
        },
        'triage',
      )
      await expect(attemptLabel).rejects.toThrow(
        'Must be a full moderator to label content',
      )
    })

    it('does not allow take down event on takendown post or reverse takedown on available post.', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
      })
      await expect(
        modClient.performTakedown({
          subject: repoSubject(sc.dids.bob),
        }),
      ).rejects.toThrow('Subject is already taken down')

      // Cleanup
      await modClient.performReverseTakedown({
        subject: repoSubject(sc.dids.bob),
      })
      await expect(
        modClient.performReverseTakedown({
          subject: repoSubject(sc.dids.bob),
        }),
      ).rejects.toThrow('Subject is not taken down')
    })

    it('restarts an account suspension when it is suspended again', async ({
      network,
      sc,
      moderation: { getRepoLabels },
    }) => {
      const modClient = network.ozone.getModClient()
      const getSuspendUntil = async () => {
        const { subjectStatuses } = await modClient.queryStatuses(
          { subject: sc.dids.bob },
          'moderator',
        )
        return subjectStatuses[0]?.suspendUntil
      }

      await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
        durationInHours: 24,
      })
      const firstSuspendUntil = await getSuspendUntil()
      assert(firstSuspendUntil)

      await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
        durationInHours: 72,
      })
      const secondSuspendUntil = await getSuspendUntil()
      assert(secondSuspendUntil)

      // The new suspension runs from now, not from the end of the first one
      expect(secondSuspendUntil > firstSuspendUntil).toBe(true)
      expect(
        secondSuspendUntil > new Date(Date.now() + 71 * HOUR).toISOString(),
      ).toBe(true)
      expect(
        secondSuspendUntil < new Date(Date.now() + 73 * HOUR).toISOString(),
      ).toBe(true)
      await expect(getRepoLabels(sc.dids.bob)).resolves.toContain('!suspend')

      // A suspended account can't be permanently taken down without first
      // reversing the suspension
      await expect(
        modClient.performTakedown({ subject: repoSubject(sc.dids.bob) }),
      ).rejects.toThrow('Subject is already taken down')

      await modClient.performReverseTakedown({
        subject: repoSubject(sc.dids.bob),
      })
    })

    it('does not replace a permanent account takedown with a suspension', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      await modClient.performTakedown({ subject: repoSubject(sc.dids.bob) })
      await expect(
        modClient.performTakedown({
          subject: repoSubject(sc.dids.bob),
          durationInHours: 24,
        }),
      ).rejects.toThrow('Subject is already taken down')

      await modClient.performReverseTakedown({
        subject: repoSubject(sc.dids.bob),
      })
    })

    it('fans out repo takedowns', async ({
      network,
      sc,
      moderation: { getLabel },
    }) => {
      const bskyAgent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      const modClient = network.ozone.getModClient()
      await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
      })
      await network.processAll()

      const pdsRes1 = await pdsAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.bob,
        },
        { headers: network.pds.adminAuthHeaders() },
      )
      expect(pdsRes1.data.takedown?.applied).toBe(true)

      const bskyRes1 = await bskyAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.bob,
        },
        {
          headers: await network.modServiceHeaders(
            'com.atproto.admin.getSubjectStatus',
          ),
        },
      )
      expect(bskyRes1.data.takedown?.applied).toBe(true)

      const takedownLabel1 = await getLabel(sc.dids.bob, TAKEDOWN_LABEL)
      expect(takedownLabel1).toBeDefined()

      // cleanup
      await modClient.performReverseTakedown({
        subject: repoSubject(sc.dids.bob),
      })
      await network.processAll()

      const pdsRes2 = await pdsAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.bob,
        },
        { headers: network.pds.adminAuthHeaders() },
      )
      expect(pdsRes2.data.takedown?.applied).toBe(false)

      const bskyRes2 = await bskyAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.bob,
        },
        {
          headers: await network.modServiceHeaders(
            'com.atproto.admin.getSubjectStatus',
          ),
        },
      )
      expect(bskyRes2.data.takedown?.applied).toBe(false)

      const takedownLabel2 = await getLabel(sc.dids.bob, TAKEDOWN_LABEL)
      expect(takedownLabel2).toBeUndefined()
    })

    it('allows full moderators to takedown.', async ({
      network,
      sc,
      moderation: { reverse },
    }) => {
      const modClient = network.ozone.getModClient()
      await modClient.emitEvent(
        {
          event: {
            $type: 'tools.ozone.moderation.defs#modEventTakedown',
          },
          createdBy: 'did:example:moderator',
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.bob,
          },
        },
        'moderator',
      )
      // cleanup
      await reverse({
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
      })
    })

    it('does not allow non-full moderators to takedown.', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const attemptTakedownTriage = modClient.emitEvent(
        {
          event: {
            $type: 'tools.ozone.moderation.defs#modEventTakedown',
          },
          createdBy: 'did:example:moderator',
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.bob,
          },
        },
        'triage',
      )
      await expect(attemptTakedownTriage).rejects.toThrow(
        'Must be a full moderator to take this type of action',
      )
    })

    it('automatically reverses actions marked with duration', async ({
      network,
      sc,
    }) => {
      const { ozone } = network
      const modClient = network.ozone.getModClient()
      await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: repoSubject(sc.dids.bob),
        reportedBy: sc.dids.alice,
      })
      const action = await modClient.performTakedown({
        subject: repoSubject(sc.dids.bob),
        // Use negative value to set the expiry time in the past so that the action is automatically reversed
        // right away without having to wait n number of hours for a successful assertion
        durationInHours: -1,
      })
      await ozone.processAll()

      const statusesAfterTakedown = await modClient.queryStatuses(
        { subject: sc.dids.bob },
        'moderator',
      )

      expect(statusesAfterTakedown.subjectStatuses[0]).toMatchObject({
        takendown: true,
      })

      // In the actual app, this will be instantiated and run on server startup
      const reverser = new EventReverser(
        network.ozone.ctx.db,
        network.ozone.ctx.modService,
      )
      await reverser.findAndRevertDueActions()
      await ozone.processAll()

      const [eventList, statuses] = await Promise.all([
        modClient.queryEvents({ subject: sc.dids.bob }, 'moderator'),
        modClient.queryStatuses({ subject: sc.dids.bob }, 'moderator'),
      ])

      expect(statuses.subjectStatuses[0]).toMatchObject({
        takendown: false,
        reviewState: ToolsOzoneModerationDefs.REVIEWCLOSED,
      })
      // Verify that the automatic reversal is attributed to the original moderator of the temporary action
      // and that the reason is set to indicate that the action was automatically reversed.
      expect(eventList.events[0]).toMatchObject({
        createdBy: action.createdBy,
        event: {
          $type: 'tools.ozone.moderation.defs#modEventReverseTakedown',
          comment:
            '[SCHEDULED_REVERSAL] Reverting action as originally scheduled',
        },
      })
    })

    it('allows conversation escalate', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      const subject = {
        $type: 'chat.bsky.convo.defs#convoRef',
        did: sc.dids.bob,
        convoId: '123',
      }
      await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventEscalate',
          comment: 'Y',
        },
        subject,
        createdBy: 'did:example:admin',
      })

      const status = await network.ozone.ctx.db.db
        .selectFrom('moderation_subject_status')
        .selectAll()
        .where('did', '=', subject.did)
        .where('recordPath', '=', '')
        .where('convoId', '=', subject.convoId)
        .executeTakeFirst()

      expect(status?.reviewState).toEqual(
        ToolsOzoneModerationDefs.REVIEWESCALATED,
      )
    })
  })

  describe('blob takedown', () => {
    it('sets blobCids in moderation status', async ({
      network,
      blobTakedown: { post, blob },
    }) => {
      const modClient = network.ozone.getModClient()
      const { subjectStatuses } = await modClient.queryStatuses({
        subject: post.ref.uriStr,
      })

      expect(subjectStatuses[0].subjectBlobCids).toEqual([
        blob.image.ref.toString(),
      ])
    })

    it('prevents resolution of blob', async ({
      network,
      sc,
      blobTakedown: { blob },
    }) => {
      const blobPath = `/blob/${sc.dids.carol}/${blob.image.ref.toString()}`
      const resolveBlob = await fetch(`${network.bsky.url}${blobPath}`)
      expect(resolveBlob.status).toEqual(404)
      expect(await resolveBlob.json()).toEqual({
        error: 'NotFoundError',
        message: 'Blob not found',
      })
    })

    // @TODO add back in with image invalidation, see bluesky-social/atproto#2087
    it.skip('prevents image blob from being served, even when cached.', async ({
      blobTakedown: { imageUri },
    }) => {
      const fetchImage = await fetch(imageUri)
      expect(fetchImage.status).toEqual(404)
      expect(await fetchImage.json()).toMatchObject({
        message: 'Blob not found',
      })
    })

    it('invalidates the image in the cdn', async ({
      sc,
      mockInvalidator,
      blobTakedown: { blob },
    }) => {
      const blobCid = blob.image.ref.toString()
      expect(mockInvalidator.invalidated.length).toBe(1)
      expect(mockInvalidator.invalidated.at(0)?.subject).toBe(blobCid)
      expect(mockInvalidator.invalidated.at(0)?.paths.at(0)).toEqual(
        `/path1/${sc.dids.carol}/${blobCid}`,
      )
      expect(mockInvalidator.invalidated.at(0)?.paths.at(1)).toEqual(
        `/path2/${sc.dids.carol}/${blobCid}`,
      )
    })

    it('invalidates video renditions', async ({
      sc,
      mockVideoInvalidator,
      blobTakedown: { blob },
    }) => {
      const blobCid = blob.image.ref.toString()
      expect(mockVideoInvalidator.invalidated).toEqual([
        { did: sc.dids.carol, cid: blobCid },
      ])
    })

    it('fans takedown out to pds', async ({
      network,
      sc,
      blobTakedown: { blob },
    }) => {
      const pdsAgent = network.pds.getAgent()
      const res = await pdsAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.carol,
          blob: blob.image.ref.toString(),
        },
        { headers: network.pds.adminAuthHeaders() },
      )
      expect(res.data.takedown?.applied).toBe(true)
    })

    it('restores blob when action is reversed.', async ({
      network,
      sc,
      blobTakedown: { post, blob, imageUri },
    }) => {
      const modClient = network.ozone.getModClient()
      await modClient.performReverseTakedown({
        subject: recordSubject(post.ref),
        subjectBlobCids: [blob.image.ref.toString()],
      })

      await network.processAll()

      // Can resolve blob
      const blobPath = `/blob/${sc.dids.carol}/${blob.image.ref.toString()}`
      const resolveBlob = await fetch(`${network.bsky.url}${blobPath}`)
      expect(resolveBlob.status).toEqual(200)

      // Can fetch through image server
      const fetchImage = await fetch(imageUri)
      expect(fetchImage.status).toEqual(200)
      const size = Number(fetchImage.headers.get('content-length'))
      expect(size).toBeGreaterThan(9000)
    })

    it('fans reversal out to pds', async ({
      network,
      sc,
      blobTakedown: { blob },
    }) => {
      const pdsAgent = network.pds.getAgent()
      const res = await pdsAgent.api.com.atproto.admin.getSubjectStatus(
        {
          did: sc.dids.carol,
          blob: blob.image.ref.toString(),
        },
        { headers: network.pds.adminAuthHeaders() },
      )
      expect(res.data.takedown?.applied).toBe(false)
    })
  })
})

class MockInvalidator implements ImageInvalidator {
  invalidated: { subject: string; paths: string[] }[] = []

  async invalidate(subject: string, paths: string[]) {
    this.invalidated.push({ subject, paths })
  }
}

class MockVideoInvalidator implements VideoInvalidator {
  invalidated: { did: string; cid: string }[] = []

  async invalidate(did: string, cid: string) {
    this.invalidated.push({ did, cid })
  }
}
