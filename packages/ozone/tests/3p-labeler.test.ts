import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { OzoneServiceProfile, ReservedPort, TestOzone } from '@atproto/dev-env'
import { LABELER_HEADER_NAME } from '../src/util.js'
import { postsTest } from './_fixtures.js'

type LabelVals = {
  createLabelVals?: string[]
  negateLabelVals?: string[]
}

const it = postsTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: { authDisableAnonymous: true },
    },
  )
  .extend(
    'thirdPartyLabeler',
    { scope: 'file' },
    async ({ network }, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const socket = stack.use(await ReservedPort.create())
      const profile = await OzoneServiceProfile.create(
        network.plc.url,
        socket.url,
        {
          email: 'third-party@test.com',
          handle: 'third-party.test',
          password: 'hunter2',
        },
      )
      const thirdPartyLabeler = stack.use(
        await TestOzone.create({
          socket,
          plcUrl: network.plc.url,
          signingKey: profile.key,
          serverDid: profile.did,
          dbPostgresSchema: 'ozone_third_party',
          dbPostgresUrl: network.ozone.ctx.cfg.db.postgresUrl,
          appviewUrl: network.bsky.url,
          appviewDid: network.bsky.ctx.cfg.serverDid,
          appviewPushEvents: true,
          pdsUrl: network.pds.url,
          pdsDid: network.pds.ctx.cfg.service.did,
        }),
      )
      await profile.createAccount(network.pds)
      await profile.createRecords()
      await network.processAll()
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return thirdPartyLabeler
    },
  )
  // Labels alice, or her first post, through a labeler, and waits for the
  // labels to reach the appview.
  .extend('labeling', { scope: 'file' }, async ({ network, sc }) => {
    const waitForLabels = async (labeler: TestOzone) => {
      await network.processAll()
      await network.bsky.labelSub.processAll({
        [labeler.ctx.cfg.service.did]: await labeler.ctx.sequencer.curr(),
      })
    }

    const labelAccount = async (
      labeler: TestOzone,
      { createLabelVals = [], negateLabelVals = [] }: LabelVals,
    ) => {
      const subject = {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      }
      await labeler.getModClient().emitEvent(
        {
          subject,
          event: {
            $type: 'tools.ozone.moderation.defs#modEventLabel',
            createLabelVals,
            negateLabelVals,
          },
          createdBy: sc.dids.carol,
        },
        'moderator',
      )
      await waitForLabels(labeler)
    }

    const labelPost = async (
      labeler: TestOzone,
      { createLabelVals = [], negateLabelVals = [] }: LabelVals,
    ) => {
      const subject = {
        $type: 'com.atproto.repo.strongRef',
        uri: sc.posts[sc.dids.alice][0].ref.uriStr,
        cid: sc.posts[sc.dids.alice][0].ref.cidStr,
      }
      await labeler.getModClient().emitEvent(
        {
          subject,
          event: {
            $type: 'tools.ozone.moderation.defs#modEventLabel',
            createLabelVals,
            negateLabelVals,
          },
          createdBy: sc.dids.carol,
        },
        'moderator',
      )
      await waitForLabels(labeler)
    }

    return { labelAccount, labelPost }
  })

describe('labels from 3p labelers', () => {
  describe('record labels', () => {
    it('includes only labels from current authority by default', async ({
      network: { ozone },
      sc,
      thirdPartyLabeler,
      labeling: { labelPost },
    }) => {
      const agent = ozone.getAgent()
      const thirdPartyAgent = thirdPartyLabeler.getAgent()
      await Promise.all([
        labelPost(ozone, { createLabelVals: ['spam'] }),
        labelPost(thirdPartyLabeler, { createLabelVals: ['weird'] }),
      ])

      const [
        { data: recordFromCurrentAuthority },
        { data: recordFromThirdParty },
      ] = await Promise.all([
        agent.api.tools.ozone.moderation.getRecord(
          { uri: sc.posts[sc.dids.alice][0].ref.uriStr },
          {
            headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRecord),
          },
        ),
        thirdPartyAgent.api.tools.ozone.moderation.getRecord(
          { uri: sc.posts[sc.dids.alice][0].ref.uriStr },
          {
            headers: await thirdPartyLabeler.modHeaders(
              ids.ToolsOzoneModerationGetRecord,
            ),
          },
        ),
      ])

      const currentAuthorityLabels = recordFromCurrentAuthority.labels?.map(
        (l) => l.val,
      )
      const thirdPartyLabels = recordFromThirdParty.labels?.map((l) => l.val)
      expect(currentAuthorityLabels).toContain('spam')
      expect(currentAuthorityLabels).not.toContain('weird')
      expect(thirdPartyLabels).toContain('weird')
      expect(thirdPartyLabels).not.toContain('spam')
    })

    it('includes labels from all authorities requested via header', async ({
      network: { ozone },
      sc,
      thirdPartyLabeler,
    }) => {
      const agent = ozone.getAgent()
      const authHeaders = await ozone.modHeaders(
        ids.ToolsOzoneModerationGetRecord,
      )
      const { data: recordIncludingExternalLabels } =
        await agent.api.tools.ozone.moderation.getRecord(
          { uri: sc.posts[sc.dids.alice][0].ref.uriStr },
          {
            headers: {
              ...authHeaders,
              [LABELER_HEADER_NAME]: [
                thirdPartyLabeler.ctx.cfg.service.did,
                ozone.ctx.cfg.service.did,
              ].join(','),
            },
          },
        )
      const labelVals = recordIncludingExternalLabels.labels?.map((l) => l.val)
      const labelSources = recordIncludingExternalLabels.labels?.map(
        (l) => l.src,
      )
      expect(labelVals).toContain('weird')
      expect(labelVals).toContain('spam')
      expect(labelSources).toContain(thirdPartyLabeler.ctx.cfg.service.did)
      expect(labelSources).toContain(ozone.ctx.cfg.service.did)
    })
  })

  describe('repo labels', () => {
    it('includes only labels from current authority by default', async ({
      network: { ozone },
      sc,
      thirdPartyLabeler,
      labeling: { labelAccount },
    }) => {
      const agent = ozone.getAgent()
      const thirdPartyAgent = thirdPartyLabeler.getAgent()
      await Promise.all([
        labelAccount(ozone, { createLabelVals: ['spam'] }),
        labelAccount(thirdPartyLabeler, { createLabelVals: ['weird'] }),
      ])

      const [{ data: repoFromCurrentAuthority }, { data: repoFromThirdParty }] =
        await Promise.all([
          agent.api.tools.ozone.moderation.getRepo(
            { did: sc.dids.alice },
            {
              headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo),
            },
          ),
          thirdPartyAgent.api.tools.ozone.moderation.getRepo(
            { did: sc.dids.alice },
            {
              headers: await thirdPartyLabeler.modHeaders(
                ids.ToolsOzoneModerationGetRepo,
              ),
            },
          ),
        ])

      const currentAuthorityLabels = repoFromCurrentAuthority.labels?.map(
        (l) => l.val,
      )
      const thirdPartyLabels = repoFromThirdParty.labels?.map((l) => l.val)
      expect(currentAuthorityLabels).toContain('spam')
      expect(currentAuthorityLabels).not.toContain('weird')
      expect(thirdPartyLabels).toContain('weird')
      expect(thirdPartyLabels).not.toContain('spam')
    })

    it('includes labels from all authorities requested via header', async ({
      network: { ozone },
      sc,
      thirdPartyLabeler,
    }) => {
      const agent = ozone.getAgent()
      const authHeaders = await ozone.modHeaders(
        ids.ToolsOzoneModerationGetRepo,
      )
      const { data: recordIncludingExternalLabels } =
        await agent.api.tools.ozone.moderation.getRepo(
          { did: sc.dids.alice },
          {
            headers: {
              ...authHeaders,
              [LABELER_HEADER_NAME]: [
                thirdPartyLabeler.ctx.cfg.service.did,
                ozone.ctx.cfg.service.did,
              ].join(','),
            },
          },
        )
      const labelVals = recordIncludingExternalLabels.labels?.map((l) => l.val)
      const labelSources = recordIncludingExternalLabels.labels?.map(
        (l) => l.src,
      )
      expect(labelVals).toContain('weird')
      expect(labelVals).toContain('spam')
      expect(labelSources).toContain(thirdPartyLabeler.ctx.cfg.service.did)
      expect(labelSources).toContain(ozone.ctx.cfg.service.did)
    })
  })
})
