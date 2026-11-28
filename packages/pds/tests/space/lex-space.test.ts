import { assert, beforeAll, describe, expect, it } from 'vitest'
import { buildAgent } from '@atproto/lex-client'
import { l } from '@atproto/lex-schema'
import {
  MemberspacePolicyManager,
  SpaceClient,
  SpaceManager,
  memberspace,
} from '@atproto/lex-space'
import type { SpaceRefString } from '@atproto/syntax'
import {
  type AtprotoDidResolver,
  createDidResolver,
} from '@atproto-labs/did-resolver'
import {
  type Actor,
  TEST_COLLECTION_ALT,
  TEST_SPACE_TYPE,
  createSpaceNetwork,
} from '../_space.js'

const note = l.record(
  'tid',
  TEST_COLLECTION_ALT,
  l.object({ text: l.string() }),
)
const group = l.space('any', TEST_SPACE_TYPE, [note])

const rkeyOf = (uri: string) => uri.split('/').pop()!

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = []
  for await (const item of iterable) items.push(item)
  return items
}

// @NOTE what @atproto/lex-space's readers rely on, and which its own tests can
// only stub: the KEM key each PDS publishes in its accounts' DID documents, as
// the SDK resolves it, verifies the MACs on what the PDS serves, and the
// PDS's operation log brings a reader's copy of a repo up to date.
describe('@atproto/lex-space against the PDS', () => {
  let didResolver: AtprotoDidResolver
  let alice: Actor // space authority, on the main PDS
  let bob: Actor // member, on another PDS

  const agentOf = (actor: Actor) =>
    buildAgent({
      did: actor.did,
      service: actor.pds.url,
      headers: actor.headers,
    })

  const open = (actor: Actor, space: SpaceRefString) =>
    SpaceClient.openSpace(group, space, { agent: agentOf(actor), didResolver })

  /** A space of alice's, of which bob is a member. */
  const createGroup = async () => {
    const { uri } = await SpaceClient.createSpace(agentOf(alice), group, {
      policy: memberspace.policy.$build({}),
    })
    const manager = await SpaceManager.open(agentOf(alice), uri, {
      policies: [MemberspacePolicyManager],
    })
    await manager.putMembers([{ did: bob.did, read: true, write: true }])
    return uri
  }

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    const { network, ...actors } = await createSpaceNetwork()
    stack.use(network)
    ;({ alice, bob } = actors)
    didResolver = createDidResolver({
      plcDirectoryUrl: network.plc.url,
      allowHttp: true,
    })

    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  it("verifies what a member's PDS serves, with the KEM key in its DID document", async () => {
    const space = await createGroup()
    const { uri } = await open(alice, space).create(
      note.$build({ text: 'from alice' }),
    )
    await open(bob, space).create(note.$build({ text: 'from bob' }))
    const bobSpace = open(bob, space)

    const record = await bobSpace.get(note.$type, {
      repo: alice.did,
      rkey: rkeyOf(uri),
    })
    expect(record.value).toEqual(note.$build({ text: 'from alice' }))

    const { body } = await bobSpace.getLatestCommit({ repo: alice.did })
    expect(body.commit).toMatchObject({ repo: alice.did, space })

    // A repo of each writer: bob's own through his session, alice's with
    // a space credential
    expect(await collect(bobSpace.allRecords())).toEqual([
      expect.objectContaining({
        repo: alice.did,
        valid: true,
        record: note.$build({ text: 'from alice' }),
      }),
      expect.objectContaining({
        repo: bob.did,
        valid: true,
        record: note.$build({ text: 'from bob' }),
      }),
    ])
  })

  it('pulls a repo in full, then incrementally', async () => {
    const space = await createGroup()
    const bobSpace = open(bob, space)
    await bobSpace.create(note.$build({ text: 'kept' }))
    const updated = rkeyOf(
      (await bobSpace.create(note.$build({ text: 'before' }))).uri,
    )
    const aliceSpace = open(alice, space)

    const snapshot = await aliceSpace.pullRepo({ repo: bob.did })
    assert(snapshot.type === 'snapshot')
    const index = new Map(
      snapshot.records.map((r) => [`${r.collection}/${r.rkey}`, r.cid]),
    )
    expect(index.size).toBe(2)

    await bobSpace.put(note.$build({ text: 'after' }), { rkey: updated })
    const created = rkeyOf(
      (await bobSpace.create(note.$build({ text: 'created' }))).uri,
    )
    const transient = await bobSpace.create(note.$build({ text: 'transient' }))
    await bobSpace.delete(note.$type, { rkey: rkeyOf(transient.uri) })

    const pulled = await aliceSpace.pullRepo({
      repo: bob.did,
      head: snapshot.head,
      lookup: (collection, rkey) => index.get(`${collection}/${rkey}`),
    })
    assert(pulled.type === 'changes')
    // The transient record, created then deleted, did not change
    expect(
      pulled.changes.map((c) => ({
        rkey: c.rkey,
        prev: c.prev?.toString() ?? null,
        record: c.record,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          rkey: updated,
          prev: index.get(`${note.$type}/${updated}`)?.toString(),
          record: note.$build({ text: 'after' }),
        },
        {
          rkey: created,
          prev: null,
          record: note.$build({ text: 'created' }),
        },
      ]),
    )
    expect(pulled.changes).toHaveLength(2)

    const full = await aliceSpace.getRepoSnapshot({ repo: bob.did })
    expect(pulled.head).toEqual(full.head)
  })
})
