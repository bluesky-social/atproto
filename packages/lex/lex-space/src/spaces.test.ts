import { describe, expect, test, vi } from 'vitest'
import { StubNetwork, group, note } from './_stub-space.test.js'
import { com } from './lexicons/index.js'
import { SpaceClient } from './space-client.js'
import { SpaceReader } from './space-reader.js'
import { Spaces } from './spaces.js'

const it = test
  .extend('net', () => new StubNetwork())
  .extend('alice', ({ net }) => net.createAccount('alice'))
  .extend('bob', ({ net }) => net.createAccount('bob'))
  .extend(
    'spaces',
    ({ net }) =>
      new Spaces({ didResolver: net.didResolver, safeFetch: net.fetch }),
  )

describe(Spaces, () => {
  it('requires a safeFetch outside of end-user devices', () => {
    expect(() => new Spaces()).toThrow(
      'safeFetch is required in this environment',
    )
  })

  it('creates a space, and opens it for its members', async ({
    spaces,
    alice,
    bob,
  }) => {
    const created = await spaces.createSpace(alice.agent, group, {
      skey: 'created',
      policy: com.atproto.memberspace.policy.$build({}),
    })
    expect(created).toBeInstanceOf(SpaceClient)
    await created.create(note.$build({ text: 'from alice' }))

    const opened = spaces.openSpace(group, created.uri, { agent: bob.agent })
    expect(opened).toBeInstanceOf(SpaceClient)
    expect(opened.did).toBe(bob.did)
    await opened.create(note.$build({ text: 'from bob' }))

    const { records } = await opened.list(note.$type, { repo: alice.did })
    expect(records.map((r) => r.value)).toEqual([
      note.$build({ text: 'from alice' }),
    ])
  })

  it('opens readers', ({ net, alice, spaces }) => {
    const reader = spaces.openReader(group, net.createSpace(alice))
    expect(reader).toBeInstanceOf(SpaceReader)
    expect(reader).not.toBeInstanceOf(SpaceClient)
  })

  it('shares one DID resolver between the spaces it opens', async ({
    net,
    alice,
    bob,
  }) => {
    using resolve = vi.spyOn(net.didResolver, 'resolve')
    const spaces = new Spaces({
      didResolver: net.didResolver,
      safeFetch: net.fetch,
    })
    const space = net.createSpace(alice)
    await spaces
      .openSpace(group, space, { agent: alice.agent })
      .create(note.$build({ text: 'from alice' }))

    for (let i = 0; i < 2; i++) {
      await spaces
        .openSpace(group, space, { agent: bob.agent })
        .list(note.$type, { repo: alice.did })
    }

    const aliceResolutions = resolve.mock.calls.filter(
      ([did]) => did === alice.did,
    )
    expect(aliceResolutions).toHaveLength(1)
  })

  it('lets each call override the shared options', async ({
    net,
    alice,
    bob,
    spaces,
  }) => {
    const space = net.createSpace(alice)
    await spaces
      .openSpace(group, space, { agent: alice.agent })
      .create(note.$build({ text: 'from alice' }))

    const safeFetch = vi.fn(net.fetch)
    await spaces
      .openSpace(group, space, { agent: bob.agent, safeFetch })
      .list(note.$type, { repo: alice.did })

    expect(safeFetch).toHaveBeenCalled()
  })
})
