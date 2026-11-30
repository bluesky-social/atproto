import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AtpAgent, ids } from '@atproto/api'
import { type SeedClient, TestNetwork } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'

describe('list follow exemption', () => {
  let network: TestNetwork
  let agent: AtpAgent
  let sc: SeedClient

  beforeAll(async () => {
    network = await TestNetwork.create({
      dbPostgresSchema: 'bsky_views_list_follow_exemption',
    })
    agent = network.bsky.getAgent()
    sc = network.getSeedClient()
  })

  afterAll(async () => network?.close())

  let accountCount = 0
  const createAccount = async () => {
    const name = `user${accountCount++}`
    await sc.createAccount(name, {
      handle: `${name}.test`,
      email: `${name}@test.com`,
      password: 'hunter2',
    })
    return sc.dids[name]
  }

  // subscriber both blocks and mutes a mod list that contains target
  const setup = async (opts: {
    subscriberFollows: boolean
    targetFollows: boolean
  }) => {
    const [owner, subscriber, target] = [
      await createAccount(),
      await createAccount(),
      await createAccount(),
    ]
    const list = await sc.createList(owner, 'mod list', 'mod')
    await sc.addToList(owner, target, list)
    await sc.agent.app.bsky.graph.listblock.create(
      { repo: subscriber },
      { subject: list.uriStr, createdAt: new Date().toISOString() },
      sc.getHeaders(subscriber),
    )
    await agent.app.bsky.graph.muteActorList(
      { list: list.uriStr },
      {
        encoding: 'application/json',
        headers: await network.serviceHeaders(
          subscriber,
          ids.AppBskyGraphMuteActorList,
        ),
      },
    )
    if (opts.subscriberFollows) await sc.follow(subscriber, target)
    if (opts.targetFollows) await sc.follow(target, subscriber)
    await network.processAll()
    return { subscriber, target, listUri: list.uriStr }
  }

  const listEffects = async (subscriber: DidString, target: DidString) => {
    const dataplane = network.bsky.ctx.dataplane
    const [fromSubscriber, fromTarget, existence, viaList, muteViaList] =
      await Promise.all([
        dataplane.getRelationships({
          actorDid: subscriber,
          targetDids: [target],
        }),
        dataplane.getRelationships({
          actorDid: target,
          targetDids: [subscriber],
        }),
        dataplane.getBlockExistence({
          pairs: [
            { a: subscriber, b: target },
            { a: target, b: subscriber },
          ],
        }),
        dataplane.getBidirectionalBlockViaList({
          actorDid: target,
          targetDid: subscriber,
        }),
        dataplane.getActorMutesActorViaList({
          actorDid: subscriber,
          targetDid: target,
        }),
      ])
    return {
      blockingByList: fromSubscriber.relationships[0].blockingByList,
      mutedByList: fromSubscriber.relationships[0].mutedByList,
      blockedByList: fromTarget.relationships[0].blockedByList,
      blockExists: existence.exists,
      blockViaList: viaList.listUri ?? '',
      muteViaList: muteViaList.listUri ?? '',
    }
  }

  const applied = (listUri: string) => ({
    blockingByList: listUri,
    mutedByList: listUri,
    blockedByList: listUri,
    blockExists: [true, true],
    blockViaList: listUri,
    muteViaList: listUri,
  })

  const exempt = {
    blockingByList: '',
    mutedByList: '',
    blockedByList: '',
    blockExists: [false, false],
    blockViaList: '',
    muteViaList: '',
  }

  it.each([
    { name: 'no follows', subscriberFollows: false, targetFollows: false },
    {
      name: 'subscriber follows target',
      subscriberFollows: true,
      targetFollows: false,
    },
    {
      name: 'only target follows subscriber',
      subscriberFollows: false,
      targetFollows: true,
    },
    { name: 'mutual follow', subscriberFollows: true, targetFollows: true },
  ])('$name', async ({ subscriberFollows, targetFollows }) => {
    const { subscriber, target, listUri } = await setup({
      subscriberFollows,
      targetFollows,
    })
    expect(await listEffects(subscriber, target)).toEqual(
      subscriberFollows ? exempt : applied(listUri),
    )
  })

  it('applies the list again after the subscriber unfollows', async () => {
    const { subscriber, target, listUri } = await setup({
      subscriberFollows: true,
      targetFollows: false,
    })
    expect(await listEffects(subscriber, target)).toEqual(exempt)

    await sc.unfollow(subscriber, target)
    await network.processAll()
    expect(await listEffects(subscriber, target)).toEqual(applied(listUri))
  })
})
