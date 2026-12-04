import { describe, expect } from 'vitest'
import { networkTestWithSeed } from '../_fixtures.js'
import basicSeed from '../seeds/basic.js'

const it = networkTestWithSeed((sc) =>
  basicSeed(sc, { addModLabels: sc.network.bsky }),
)

describe('proxies appview procedures', () => {
  it('maintains muted actors.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    try {
      // mute actors
      await agent.api.app.bsky.graph.muteActor(
        { actor: bob },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await agent.api.app.bsky.graph.muteActor(
        { actor: carol },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
      // check
      const { data: result1 } = await agent.api.app.bsky.graph.getMutes(
        {},
        { headers: sc.getHeaders(alice) },
      )
      expect(result1.mutes.map((x) => x.handle).sort()).toEqual([
        'bob.test',
        'carol.test',
      ])
      // unmute actors
      await agent.api.app.bsky.graph.unmuteActor(
        { actor: bob },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
      // check
      const { data: result2 } = await agent.api.app.bsky.graph.getMutes(
        {},
        { headers: sc.getHeaders(alice) },
      )
      expect(result2.mutes.map((x) => x.handle)).toEqual(['carol.test'])
    } finally {
      await agent.api.app.bsky.graph.unmuteActor(
        { actor: bob },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await agent.api.app.bsky.graph.unmuteActor(
        { actor: carol },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
    }
  })

  it('maintains muted actor lists.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    // setup lists
    const bobList = await agent.api.app.bsky.graph.list.create(
      { repo: bob },
      {
        name: 'bob mutes',
        purpose: 'app.bsky.graph.defs#modlist',
        description: "bob's list of mutes",
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    const carolList = await agent.api.app.bsky.graph.list.create(
      { repo: carol },
      {
        name: 'carol mutes',
        purpose: 'app.bsky.graph.defs#modlist',
        description: "carol's list of mutes",
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(carol),
    )
    await network.processAll()

    try {
      // mute lists
      await agent.api.app.bsky.graph.muteActorList(
        { list: bobList.uri },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await agent.api.app.bsky.graph.muteActorList(
        { list: carolList.uri },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
      // check
      const { data: result1 } = await agent.api.app.bsky.graph.getListMutes(
        {},
        { headers: sc.getHeaders(alice) },
      )
      expect(result1.lists.map((x) => x.uri).sort()).toEqual(
        [bobList.uri, carolList.uri].sort(),
      )
      // unmute lists
      await agent.api.app.bsky.graph.unmuteActorList(
        { list: bobList.uri },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
      // check
      const { data: result2 } = await agent.api.app.bsky.graph.getListMutes(
        {},
        { headers: sc.getHeaders(alice) },
      )
      expect(result2.lists.map((x) => x.uri)).toEqual([carolList.uri])
    } finally {
      await agent.api.app.bsky.graph.unmuteActorList(
        { list: bobList.uri },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await agent.api.app.bsky.graph.unmuteActorList(
        { list: carolList.uri },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()
    }
  })

  it('maintains notification last seen state.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    // check original notifs
    const { data: result1 } =
      await agent.api.app.bsky.notification.listNotifications(
        {},
        { headers: sc.getHeaders(alice) },
      )
    expect(result1.notifications.length).toBeGreaterThanOrEqual(5)
    expect(
      result1.notifications.every((n, i) => {
        return (i === 0 && !n.isRead) || (i !== 0 && n.isRead)
      }),
    ).toBe(true)
    // update last seen
    const { indexedAt: lastSeenAt } = result1.notifications[2]
    await agent.api.app.bsky.notification.updateSeen(
      { seenAt: lastSeenAt },
      {
        headers: sc.getHeaders(alice),
        encoding: 'application/json',
      },
    )
    // check
    const { data: result2 } =
      await agent.api.app.bsky.notification.listNotifications(
        {},
        { headers: sc.getHeaders(alice) },
      )
    expect(result2.notifications.some((n) => n.isRead)).toBe(true)
    expect(result2.notifications.some((n) => !n.isRead)).toBe(true)
    expect(result2.notifications).toEqual(
      result1.notifications.map((n) => ({
        ...n,
        isRead: n.indexedAt < lastSeenAt,
      })),
    )
  })
})
