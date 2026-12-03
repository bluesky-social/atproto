import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import type { SeedClient, TestNetwork } from '@atproto/dev-env'
import { usersTest } from '@atproto/dev-infra/fixtures'
import type { DatetimeString } from '@atproto/lex'

const it = usersTest

const emitExpiringLabel = async (
  network: TestNetwork,
  sc: SeedClient,
  did: string,
) => {
  const modClient = network.ozone.getModClient()
  return modClient.emitEvent(
    {
      subject: { $type: 'com.atproto.admin.defs#repoRef', did },
      event: {
        $type: 'tools.ozone.moderation.defs#modEventLabel',
        comment: 'Testing expiring label',
        createLabelVals: ['expiring'],
        negateLabelVals: [],
        durationInHours: 1,
      },
      createdBy: sc.dids.alice,
    },
    'moderator',
  )
}

describe('expiring label', () => {
  it('Returns expiring label only within expiration period', async ({
    network,
    sc,
  }) => {
    const agent = network.ozone.getAgent()
    const getRepo = async (did: string) =>
      agent.tools.ozone.moderation.getRepo(
        { did },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetRepo,
          ),
        },
      )

    const now = new Date().toISOString()
    await emitExpiringLabel(network, sc, sc.dids.carol)
    const { data: repoWithExpiringLabel } = await getRepo(sc.dids.carol)
    expect(repoWithExpiringLabel.labels?.[0].val).toEqual('expiring')
    // Manually expire the label in db
    await network.ozone.ctx.db.db
      .updateTable('label')
      .set({ exp: now as DatetimeString })
      .where('uri', '=', sc.dids.carol)
      .execute()

    const { data: repoAfterExpiringLabel } = await getRepo(sc.dids.carol)
    expect(repoAfterExpiringLabel.labels?.length).toEqual(0)
  })
})
