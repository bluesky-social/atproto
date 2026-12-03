import { beforeAll, describe, expect, it } from 'vitest'
import { ids } from '@atproto/api'
import type AtpAgent from '@atproto/api'
import {
  type ModeratorClient,
  type SeedClient,
  TestNetwork,
  usersSeed,
} from '@atproto/dev-env'
import type { DatetimeString } from '@atproto/lex'

describe('expiring label', () => {
  let network: TestNetwork
  let sc: SeedClient
  let modClient: ModeratorClient
  let agent: AtpAgent

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'ozone_expiring_label_test',
      }),
    )
    sc = network.getSeedClient()
    agent = network.ozone.getAgent()
    modClient = network.ozone.getModClient()
    await usersSeed(sc)
    await network.processAll()
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  const emitExpiringLabel = async (did: string) =>
    modClient.emitEvent(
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

  it('Returns expiring label only within expiration period', async () => {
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
    await emitExpiringLabel(sc.dids.carol)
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
