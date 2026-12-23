import { describe, expect } from 'vitest'
import { AtpAgent, BSKY_LABELER_DID, ids } from '@atproto/api'
import { TAKEDOWN_LABEL } from '../src/mod-service/index.js'
import { usersTest } from './_fixtures.js'

const it = usersTest
  .extend('alicesList', { scope: 'file' }, async ({ network, sc }) => {
    const alicesList = await sc.createList(sc.dids.alice, "Alice's List", 'mod')
    await network.processAll()
    return alicesList
  })
  // AtpAgent's app labelers are module state, shared with the worker's later
  // files.
  .extend(
    'appLabelers',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      AtpAgent.configure({ appLabelers: [network.ozone.ctx.cfg.service.did] })
      // @TODO figure out why we even need to restore this
      onCleanup(() => {
        AtpAgent.configure({ appLabelers: [BSKY_LABELER_DID] })
      })
    },
  )
  .extend('getAlicesList', { scope: 'file' }, ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const appviewAgent = network.bsky.getAgent()
    return async () => {
      const [{ data: fromOzone }, { data: fromAppview }] = await Promise.all([
        agent.api.app.bsky.graph.getLists(
          { actor: sc.dids.alice },
          { headers: await ozone.modHeaders(ids.AppBskyGraphGetLists) },
        ),
        appviewAgent.api.app.bsky.graph.getLists(
          { actor: sc.dids.alice },
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyGraphGetLists,
            ),
          },
        ),
      ])

      return { fromOzone, fromAppview }
    }
  })

describe('admin get lists', () => {
  it('returns lists from takendown account', async ({
    network,
    sc,
    alicesList,
    getAlicesList,
  }) => {
    const modClient = network.ozone.getModClient()
    const beforeTakedown = await getAlicesList()
    expect(beforeTakedown.fromOzone.lists[0].uri).toEqual(alicesList.uriStr)
    expect(beforeTakedown.fromAppview.lists[0].uri).toEqual(alicesList.uriStr)

    // Takedown alice's account
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
    })
    await network.processAll()

    const afterTakedown = await getAlicesList()

    // Verify that takendown list is shown when queried through ozone but not through appview
    expect(afterTakedown.fromAppview.lists.length).toBe(0)
    expect(afterTakedown.fromOzone.lists[0].uri).toEqual(alicesList.uriStr)

    // Reverse alice's account takedown
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventReverseTakedown' },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
    })
    await network.processAll()
  })

  it('returns takendown lists', async ({
    network,
    alicesList,
    getAlicesList,
  }) => {
    const { ozone } = network
    const beforeTakedown = await getAlicesList()
    expect(beforeTakedown.fromOzone.lists[0].uri).toEqual(alicesList.uriStr)
    expect(beforeTakedown.fromAppview.lists[0].uri).toEqual(alicesList.uriStr)

    // Takedown alice's list using a !takedown label
    await network.bsky.db.db
      .insertInto('label')
      .values({
        src: ozone.ctx.cfg.service.did,
        uri: alicesList.uriStr,
        cid: alicesList.cidStr,
        val: TAKEDOWN_LABEL,
        neg: false,
        cts: new Date().toISOString(),
      })
      .execute()

    const afterTakedown = await getAlicesList()

    // Verify that takendown list is shown when queried through ozone but not through appview
    expect(afterTakedown.fromAppview.lists.length).toBe(0)
    expect(afterTakedown.fromOzone.lists[0].uri).toEqual(alicesList.uriStr)
  })
})
