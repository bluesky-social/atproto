import { assert, beforeEach, describe, expect, expectTypeOf, it } from 'vitest'
import {
  type StubAccount,
  StubNetwork,
  collect,
  group,
  note,
} from './_stub-space.test.js'
import { UnsupportedSpacePolicyError } from './errors.js'
import { com } from './lexicons/index.js'
import {
  type BaselineSpacePolicyManager,
  ManagedspacePolicyManager,
  MemberspacePolicyManager,
  PersonalspacePolicyManager,
  type SpacePolicy,
  SpacePolicyManager,
  baselineSpacePolicies,
  managedspace,
  memberspace,
  personalspace,
} from './policies/index.js'
import { SpaceClient } from './space-client.js'
import { SpaceManager } from './space-manager.js'

const managingApp = 'did:web:app.example#forum'

class AuditedPolicyManager extends SpacePolicyManager<memberspace.policy.Main> {
  static readonly schema = memberspace.policy.main

  isPublic(): boolean {
    return this.policy.publicRead === true
  }
}

describe(SpaceManager, () => {
  let net: StubNetwork
  let alice: StubAccount // space authority
  let bob: StubAccount // on another PDS

  beforeEach(async () => {
    net = new StubNetwork()
    alice = await net.createAccount('alice')
    bob = await net.createAccount('bob')
  })

  const createSpace = (policy?: SpacePolicy) =>
    net.createSpace(alice, { policy })

  describe('open', () => {
    it.each([
      {
        policy: memberspace.policy.$build({}),
        Manager: MemberspacePolicyManager,
      },
      {
        policy: personalspace.policy.$build({}),
        Manager: PersonalspacePolicyManager,
      },
      {
        policy: managedspace.policy.$build({ managingApp }),
        Manager: ManagedspacePolicyManager,
      },
    ])(
      'opens the baseline manager of a $policy.$type',
      async ({ policy, Manager }) => {
        const uri = createSpace(policy)
        const manager = await SpaceManager.open(alice.agent, uri)
        expectTypeOf(manager).toEqualTypeOf<BaselineSpacePolicyManager>()
        expect(manager).toBeInstanceOf(Manager)
        expect(manager.type).toBe(policy.$type)
      },
    )

    it('opens the first matching manager of the given policies', async () => {
      const uri = createSpace()
      const manager = await SpaceManager.open(alice.agent, uri, {
        policies: [AuditedPolicyManager, ...baselineSpacePolicies],
      })
      expectTypeOf(manager).toEqualTypeOf<
        AuditedPolicyManager | BaselineSpacePolicyManager
      >()
      assert(manager instanceof AuditedPolicyManager)
      expect(manager.isPublic()).toBe(false)
    })

    it('refuses a policy none of the managers support', async () => {
      const uri = createSpace(personalspace.policy.$build({}))
      const result = SpaceManager.open(alice.agent, uri, {
        policies: [MemberspacePolicyManager],
      })
      await expect(result).rejects.toBeInstanceOf(UnsupportedSpacePolicyError)
      await expect(result).rejects.toMatchObject({
        policy: { $type: personalspace.policy.$type },
      })
    })

    it('can only be used by the space authority', async () => {
      const uri = createSpace()
      expect(() => new SpaceManager(bob.agent, uri)).toThrow(TypeError)
      await expect(SpaceManager.open(bob.agent, uri)).rejects.toThrow(TypeError)
      expect(net.requests).toEqual([])
    })
  })

  it('puts, lists and removes the members of a memberspace', async () => {
    const manager = await SpaceManager.open(alice.agent, createSpace(), {
      policies: [MemberspacePolicyManager],
    })
    const member = { did: bob.did, read: true, write: false }

    await manager.putMembers([member])
    const { members } = await manager.listMembers()
    expect(members).toEqual([member])

    await manager.removeMembers([bob.did])
    expect(await collect(manager.members())).toEqual([])
  })

  describe('updatePolicy', () => {
    it('merges a partial update, or applies an updater', async () => {
      const uri = createSpace()
      const manager = await SpaceManager.open(alice.agent, uri, {
        policies: [MemberspacePolicyManager],
      })
      expectTypeOf(manager).toEqualTypeOf<MemberspacePolicyManager>()

      await manager.updatePolicy({ publicRead: true })
      expect(manager.policy).toMatchObject({ publicRead: true })

      await manager.updatePolicy((current) => ({
        ...current,
        allowedApps: ['https://app.example/client.json'],
      }))
      const { policy } = await new SpaceManager(alice.agent, uri).getSpace()
      expect(policy).toMatchObject({
        $type: memberspace.policy.$type,
        publicRead: true,
        allowedApps: ['https://app.example/client.json'],
      })
    })

    it("applies the update to the host's current policy", async () => {
      const uri = createSpace()
      const open = () =>
        SpaceManager.open(alice.agent, uri, {
          policies: [MemberspacePolicyManager],
        })
      const [manager, stale] = await Promise.all([open(), open()])

      await manager.updatePolicy({ publicRead: true })
      await stale.updatePolicy({
        allowedApps: ['https://app.example/client.json'],
      })

      const { policy } = await new SpaceManager(alice.agent, uri).getSpace()
      expect(policy).toMatchObject({
        publicRead: true,
        allowedApps: ['https://app.example/client.json'],
      })
    })

    it('refuses once the space is governed by another policy', async () => {
      const uri = createSpace()
      const manager = await SpaceManager.open(alice.agent, uri, {
        policies: [MemberspacePolicyManager],
      })
      const space = new SpaceManager(alice.agent, uri)
      await space.updateSpace(managedspace.policy.$build({ managingApp }))

      const result = manager.updatePolicy({ publicRead: true })
      await expect(result).rejects.toBeInstanceOf(UnsupportedSpacePolicyError)
      await expect(result).rejects.toMatchObject({
        policy: { $type: managedspace.policy.$type },
      })
      const { policy } = await space.getSpace()
      expect(policy).toMatchObject({
        $type: managedspace.policy.$type,
        managingApp,
      })
    })
  })

  it('migrates a space to another policy', async () => {
    const space = new SpaceManager(alice.agent, createSpace())

    await space.updateSpace(managedspace.policy.$build({ managingApp }))

    const manager = await space.managePolicy()
    expect(manager).toBeInstanceOf(ManagedspacePolicyManager)
    expect(manager.policy).toMatchObject({ managingApp })
  })

  it('removes a writer from the writer set', async () => {
    const uri = createSpace()
    await SpaceClient.openSpace(group, uri, { agent: bob.agent }).create(
      note.$build({
        text: 'from bob',
      }),
    )

    await new SpaceManager(alice.agent, uri).removeWriter(bob.did)

    const aliceSpace = SpaceClient.openSpace(group, uri, {
      agent: alice.agent,
      didResolver: net.didResolver,
      fetch: net.fetch,
    })
    expect(await collect(aliceSpace.writers())).toEqual([
      expect.objectContaining({
        $type: com.atproto.space.defs.repoRemoved.$type,
        repo: bob.did,
      }),
    ])
  })

  it('deletes a space', async () => {
    const space = new SpaceManager(alice.agent, createSpace())
    await space.deleteSpace()
    await expect(space.getSpace()).rejects.toMatchObject({
      error: 'SpaceNotFound',
    })
  })
})
