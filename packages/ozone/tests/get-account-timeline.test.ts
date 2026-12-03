import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import { postsSeed } from '@atproto/dev-env'
import { seedTest } from '@atproto/dev-infra/fixtures'
import { forSnapshot } from './_util.js'

const it = seedTest(async (sc) => {
  await postsSeed(sc)
  const modClient = sc.network.ozone.getModClient()

  // Trigger some moderation events
  await Promise.all([
    sc.createReport({
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reportedBy: sc.dids.bob,
    }),
    sc.createReport({
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reportedBy: sc.dids.carol,
    }),
    sc.createReport({
      subject: {
        $type: 'com.atproto.repo.strongRef',
        uri: sc.posts[sc.dids.alice][0].ref.uriStr,
        cid: sc.posts[sc.dids.alice][0].ref.cidStr,
      },
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reportedBy: sc.dids.bob,
    }),
  ])
  await modClient.performTakedown({
    subject: {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
    },
  })
})

describe('account timeline', () => {
  it('Returns entire timeline of events for a given account', async ({
    network,
    sc,
  }) => {
    const agent = network.ozone.getAgent()
    const getAccountTimeline = async (did: string) =>
      agent.tools.ozone.moderation.getAccountTimeline(
        { did },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetAccountTimeline,
          ),
        },
      )

    const {
      data: { timeline },
    } = await getAccountTimeline(sc.dids.alice)

    expect(forSnapshot(timeline[0].summary)).toMatchSnapshot()
  })
})
