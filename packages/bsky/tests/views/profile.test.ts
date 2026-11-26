import assert from 'node:assert'
import fs from 'node:fs/promises'
import { Timestamp } from '@bufbuild/protobuf'
import { describe, expect, vi } from 'vitest'
import {
  type AppBskyEmbedExternal,
  type ComGermnetworkDeclaration,
  ids,
} from '@atproto/api'
import { HOUR, MINUTE } from '@atproto/common'
import {
  type SeedClient,
  type TestNetwork,
  assetPath,
  basicSeed,
} from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { com } from '../../src/lexicons/index.js'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot, stripViewer } from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  await basicSeed(sc)

  await sc.createAccount('eve', {
    handle: 'eve.test',
    email: 'eve@test.com',
    password: 'eve-pass',
  })
  await sc.createProfile(
    sc.dids.eve,
    'eve',
    `It's me, eve`,
    undefined,
    undefined,
    {
      pronouns: 'They/them',
      // Not allowing that to go through, even though is a valid URL.
      website: 'wss://jetstream1.us-east.bsky.network',
    },
  )

  await sc.createAccount('frank', {
    handle: 'frank.test',
    email: 'frank@test.com',
    password: 'frank-pass',
  })
  await sc.createProfile(
    sc.dids.frank,
    'frank',
    `It's me, frank`,
    undefined,
    undefined,
    {
      website: 'https://frank.example.com',
    },
  )

  await sc.createAccount('noprofile', {
    handle: 'noprofile.test',
    email: 'noprofile@test.com',
    password: 'noprofile-pass',
  })
})
  // The profile links tests' account, and their helpers.
  .extend('links', { scope: 'file' }, async ({ network, sc }) => {
    await sc.createAccount('linky', {
      handle: 'linky.test',
      email: 'linky@test.com',
      password: 'linky-pass',
    })
    const linky = sc.dids.linky

    const createLink = async (
      did: DidString,
      url: string,
      title?: string,
      selfLabels?: string[],
    ) => {
      const res = await sc.agent.com.atproto.repo.createRecord(
        {
          repo: did,
          collection: 'app.bsky.actor.link',
          record: {
            url,
            title,
            createdAt: new Date().toISOString(),
            labels: selfLabels
              ? com.atproto.label.defs.selfLabels.$build({
                  values: selfLabels.map((val) => ({ val })),
                })
              : undefined,
          },
        },
        { headers: sc.getHeaders(did), encoding: 'application/json' },
      )
      return { uri: res.data.uri, cid: res.data.cid }
    }

    const getLinks = async (labelers?: string) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: linky },
        {
          headers: {
            ...(labelers ? { 'atproto-accept-labelers': labelers } : {}),
            ...(await network.serviceHeaders(
              alice,
              ids.AppBskyActorGetProfile,
            )),
          },
        },
      )
      return data.links
    }

    await network.processAll()
    return { linky, createLink, getLinks }
  })

describe('pds profile views', () => {
  it.beforeEach(({ network }) => network.processAll())

  // @TODO(bsky) blocked by actor takedown via labels.

  it('fetches own profile', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const aliceForAlice = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    expect(forSnapshot(aliceForAlice.data)).toMatchSnapshot()
  })

  it('returns empty profile if actor exists but has no profile', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, noprofile } = sc.dids
    const res = await agent.app.bsky.actor.getProfile(
      { actor: noprofile },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('returns empty profile for actor that exists but has no profile', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob, noprofile } = sc.dids
    const res = await agent.app.bsky.actor.getProfiles(
      { actors: [bob, noprofile] },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfiles,
        ),
      },
    )

    expect(res.data.profiles).toHaveLength(2)
    expect(res.data.profiles[0].did).toBe(bob)
    expect(res.data.profiles[1].did).toBe(noprofile)
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('reflects self-labels', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const aliceForBob = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    const labels = aliceForBob.data.labels
      ?.filter((label) => label.src === alice)
      .map((label) => label.val)
      .sort()

    expect(labels).toEqual(['self-label-a', 'self-label-b'])
  })

  it("fetches other's profile, with a follow", async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const aliceForBob = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    expect(forSnapshot(aliceForBob.data)).toMatchSnapshot()
  })

  it("fetches other's profile, without a follow", async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { bob, dan } = sc.dids
    const danForBob = await agent.api.app.bsky.actor.getProfile(
      { actor: dan },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    expect(forSnapshot(danForBob.data)).toMatchSnapshot()
  })

  it('fetches multiple profiles', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob, dan, eve, frank } = sc.dids
    const {
      data: { profiles },
    } = await agent.api.app.bsky.actor.getProfiles(
      {
        actors: [
          alice,
          'bob.test',
          'did:example:missing',
          'carol.test',
          dan,
          eve,
          frank,
          'missing.test',
        ],
      },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfiles),
      },
    )

    expect(profiles.map((p) => p.handle)).toEqual([
      'alice.test',
      'bob.test',
      'carol.test',
      'dan.test',
      'eve.test',
      'frank.test',
    ])

    expect(forSnapshot(profiles)).toMatchSnapshot()
  })

  it('presents avatars & banners', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice } = sc.dids
    const avatarImg = await fs.readFile(assetPath('key-portrait-small.jpg'))
    const bannerImg = await fs.readFile(assetPath('key-landscape-small.jpg'))
    const avatarRes = await pdsAgent.api.com.atproto.repo.uploadBlob(
      avatarImg,
      {
        headers: sc.getHeaders(alice),
        encoding: 'image/jpeg',
      },
    )
    const bannerRes = await pdsAgent.api.com.atproto.repo.uploadBlob(
      bannerImg,
      {
        headers: sc.getHeaders(alice),
        encoding: 'image/jpeg',
      },
    )

    await updateProfile(sc, alice, {
      displayName: 'ali',
      description: 'new descript',
      avatar: avatarRes.data.blob,
      banner: bannerRes.data.blob,
    })
    await network.processAll()

    const aliceForAlice = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    expect(forSnapshot(aliceForAlice.data)).toMatchSnapshot()
  })

  it('presents avatar & banner alt text only with its image', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice } = sc.dids
    const grace = await sc.createAccount('grace', {
      handle: 'grace.test',
      email: 'grace@test.com',
      password: 'grace-pass',
    })
    const bannerImg = await fs.readFile(assetPath('key-landscape-small.jpg'))
    const bannerRes = await pdsAgent.api.com.atproto.repo.uploadBlob(
      bannerImg,
      { headers: sc.getHeaders(grace.did), encoding: 'image/jpeg' },
    )
    // the seed client always sets an avatar
    await sc.createProfile(
      grace.did,
      'grace',
      `It's me, grace`,
      undefined,
      undefined,
      {
        avatarAlt: 'A cat asleep on a keyboard',
        banner: bannerRes.data.blob,
        bannerAlt: 'Mountains at sunset',
      },
    )
    await network.processAll()

    const headers = await network.serviceHeaders(
      alice,
      ids.AppBskyActorGetProfile,
    )
    const { data: detailed } = await agent.app.bsky.actor.getProfile(
      { actor: grace.did },
      { headers },
    )
    expect(detailed.avatarAlt).toBe('A cat asleep on a keyboard')
    expect(detailed.bannerAlt).toBe('Mountains at sunset')

    const { data: typeahead } =
      await agent.app.bsky.actor.searchActorsTypeahead(
        { q: 'grace' },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorSearchActorsTypeahead,
          ),
        },
      )
    const basic = typeahead.actors.find((actor) => actor.did === grace.did)
    expect(basic?.avatarAlt).toBe('A cat asleep on a keyboard')

    // removing the images leaves the alt text in the record, but not in views
    await updateProfile(sc, grace.did, {
      displayName: 'grace',
      avatarAlt: 'A cat asleep on a keyboard',
      bannerAlt: 'Mountains at sunset',
    })
    await network.processAll()

    const { data: imageless } = await agent.app.bsky.actor.getProfile(
      { actor: grace.did },
      { headers },
    )
    expect(imageless.avatar).toBeUndefined()
    expect(imageless.avatarAlt).toBeUndefined()
    expect(imageless.bannerAlt).toBeUndefined()
  })

  it('fetches profile by handle', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const byDid = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    const byHandle = await agent.api.app.bsky.actor.getProfile(
      { actor: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    expect(byHandle.data).toEqual(byDid.data)
  })

  it('fetches profile unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: authed } = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.actor.getProfile({
      actor: alice,
    })
    expect(unauthed).toEqual(stripViewer(authed))
  })

  it('fetches multiple profiles unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: authed } = await agent.api.app.bsky.actor.getProfiles(
      {
        actors: [alice, 'bob.test', 'missing.test'],
      },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfiles),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.actor.getProfiles({
      actors: [alice, 'bob.test', 'missing.test'],
    })
    expect(unauthed.profiles.length).toBeGreaterThan(0)
    expect(unauthed.profiles).toEqual(authed.profiles.map(stripViewer))
  })

  it('blocked by actor takedown', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await network.bsky.ctx.dataplane.takedownActor({
      did: alice,
    })
    const promise = agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    await expect(promise).rejects.toThrow('Account has been suspended')

    // Cleanup
    await network.bsky.ctx.dataplane.untakedownActor({
      did: alice,
    })
  })

  describe('status', () => {
    const embed: AppBskyEmbedExternal.Main = {
      $type: 'app.bsky.embed.external',
      external: {
        uri: 'https://example.com',
        title: 'TestImage',
        description: 'testLink',
      },
    }

    it(`omits status if doesn't exist`, async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.status).toBeUndefined()
    })

    it('returns active status when within the duration', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await sc.agent.com.atproto.repo.createRecord(
        {
          repo: alice,
          collection: ids.AppBskyActorStatus,
          rkey: 'self',
          record: {
            status: 'app.bsky.actor.status#live',
            embed,
            durationMinutes: 10,
            createdAt: new Date().toISOString(),
          },
        },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(forSnapshot(data.status)).toMatchSnapshot()
    })

    it('limits the minimum duration', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await sc.agent.com.atproto.repo.putRecord(
        {
          repo: alice,
          collection: ids.AppBskyActorStatus,
          rkey: 'self',
          record: {
            status: 'app.bsky.actor.status#live',
            embed,
            durationMinutes: 1,
            createdAt: new Date().toISOString(),
          },
        },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )

      assert(data.status)
      const createdAt = new Date(data.status.record.createdAt as string)
      const expiresAt = new Date(data.status.expiresAt as string)
      expect(expiresAt.getTime() - createdAt.getTime()).toBe(5 * MINUTE)
    })

    it('limits the maximum duration', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await sc.agent.com.atproto.repo.putRecord(
        {
          repo: alice,
          collection: ids.AppBskyActorStatus,
          rkey: 'self',
          record: {
            status: 'app.bsky.actor.status#live',
            embed,
            durationMinutes: 1_440, // 1 day in minutes
            createdAt: new Date().toISOString(),
          },
        },
        {
          headers: sc.getHeaders(alice),
          encoding: 'application/json',
        },
      )
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )

      assert(data.status)
      const createdAt = new Date(data.status.record.createdAt as string)
      const expiresAt = new Date(data.status.expiresAt as string)
      expect(expiresAt.getTime() - createdAt.getTime()).toBe(4 * HOUR)
    })

    describe('when outside the duration', () => {
      const now = '2021-01-01T01:00:00.000Z'
      const nowPlus15M = '2021-01-01T01:15:00.000Z'

      it.beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(new Date(now))
        return () => {
          vi.useRealTimers()
        }
      })

      it('returns inactive status', async ({ network, sc }) => {
        const agent = network.bsky.getAgent()
        const { alice } = sc.dids
        await sc.agent.com.atproto.repo.putRecord(
          {
            repo: alice,
            collection: ids.AppBskyActorStatus,
            rkey: 'self',
            record: {
              status: 'app.bsky.actor.status#live',
              embed,
              durationMinutes: 10,
              createdAt: new Date().toISOString(),
            },
          },
          {
            headers: sc.getHeaders(alice),
            encoding: 'application/json',
          },
        )
        await network.processAll()

        vi.setSystemTime(new Date(nowPlus15M))

        const { data } = await agent.api.app.bsky.actor.getProfile(
          { actor: alice },
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyActorGetProfile,
            ),
          },
        )

        // Doesn't need `forSnapshot` because the dates are already mocked.
        expect(forSnapshot(data.status)).toMatchSnapshot()
      })
    })

    describe('labeled', () => {
      it.beforeAll(async ({ network, sc }) => {
        const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
        const { alice } = sc.dids
        const res = await sc.agent.com.atproto.repo.putRecord(
          {
            repo: alice,
            collection: ids.AppBskyActorStatus,
            rkey: 'self',
            record: {
              status: 'app.bsky.actor.status#live',
              embed,
              durationMinutes: 10,
              createdAt: new Date().toISOString(),
            },
          },
          {
            headers: sc.getHeaders(alice),
            encoding: 'application/json',
          },
        )
        await network.processAll()

        await createLabel(network, {
          src: labelerDid,
          uri: res.data.uri,
          cid: res.data.cid,
          val: 'spam',
        })
        await network.processAll()
      })

      it('returns labels on statusView', async ({ network, sc }) => {
        const agent = network.bsky.getAgent()
        const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
        const { alice, bob } = sc.dids
        const { data } = await agent.api.app.bsky.actor.getProfile(
          { actor: alice },
          {
            headers: {
              'atproto-accept-labelers': labelerDid,
              ...(await network.serviceHeaders(
                bob,
                ids.AppBskyActorGetProfile,
              )),
            },
          },
        )

        expect(data.status?.labels).toBeDefined()
        expect(data.status?.labels?.length).toBe(1)
        expect(data.status?.labels?.at(0)?.val).toBe('spam')
      })
    })

    /*
     * THIS ONE MUST BE LAST, since a takedown of a `self` rkey record prevents
     * subsequent hydrations of that record.
     */
    describe('when taken down', () => {
      it.beforeAll(async ({ network, sc }) => {
        const { alice } = sc.dids
        const res = await sc.agent.com.atproto.repo.putRecord(
          {
            repo: alice,
            collection: ids.AppBskyActorStatus,
            rkey: 'self',
            record: {
              status: 'app.bsky.actor.status#live',
              embed,
              durationMinutes: 10,
              createdAt: new Date().toISOString(),
            },
          },
          {
            headers: sc.getHeaders(alice),
            encoding: 'application/json',
          },
        )
        await network.processAll()

        await network.bsky.ctx.dataplane.takedownRecord({
          recordUri: res.data.uri,
        })
        await network.processAll()
      })

      it('it returns the live status with isDisabled=true for status owner', async ({
        network,
        sc,
      }) => {
        const agent = network.bsky.getAgent()
        const { alice } = sc.dids
        const { data } = await agent.api.app.bsky.actor.getProfile(
          { actor: alice },
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyActorGetProfile,
            ),
          },
        )

        expect(data.status?.isDisabled).toBe(true)
        expect(forSnapshot(data.status)).toMatchSnapshot()
      })

      it('it does not return the live status for non-owner', async ({
        network,
        sc,
      }) => {
        const agent = network.bsky.getAgent()
        const { alice, bob } = sc.dids
        const { data } = await agent.api.app.bsky.actor.getProfile(
          { actor: alice },
          {
            headers: await network.serviceHeaders(
              bob,
              ids.AppBskyActorGetProfile,
            ),
          },
        )

        expect(forSnapshot(data.status)).toBeUndefined()
      })
    })
  })

  describe('chat', () => {
    it('omits chat if no declaration exists', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.associated?.chat).toBeUndefined()
    })

    it('returns allowIncoming when only that field is set', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice, dan } = sc.dids
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: dan },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.associated?.chat).toEqual({
        allowIncoming: 'none',
      })
    })

    it('returns both allowIncoming and allowGroupInvites when both are set', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice, eve } = sc.dids
      await sc.agent.com.atproto.repo.putRecord(
        {
          repo: eve,
          collection: ids.ChatBskyActorDeclaration,
          rkey: 'self',
          record: {
            $type: ids.ChatBskyActorDeclaration,
            allowIncoming: 'following',
            allowGroupInvites: 'all',
          },
        },
        {
          headers: sc.getHeaders(eve),
          encoding: 'application/json',
        },
      )
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: eve },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.associated?.chat).toEqual({
        allowIncoming: 'following',
        allowGroupInvites: 'all',
      })
    })
  })

  describe('links', () => {
    it('omits links for profiles without them', async ({
      network,
      sc,
      links: { linky, getLinks },
    }) => {
      await updateProfile(sc, linky, { displayName: 'links' })
      await network.processAll()
      expect(await getLinks()).toBeUndefined()
    })

    it('returns link records in profile order, skipping ones that break the rules', async ({
      network,
      sc,
      links: { linky, createLink, getLinks },
    }) => {
      const { alice } = sc.dids
      const support = await createLink(
        linky,
        'https://ko-fi.com/linky',
        'Tip jar',
      )
      const site = await createLink(linky, 'https://example.com')
      const shortener = await createLink(linky, 'https://bit.ly/abc')
      const insecure = await createLink(linky, 'http://example.org')
      const someoneElses = await createLink(alice, 'https://alice.example')
      await updateProfile(sc, linky, {
        displayName: 'links',
        links: [site, shortener, insecure, someoneElses, support],
      })
      await network.processAll()

      const links = await getLinks()
      expect(links?.map((link) => link.uri)).toEqual([site.uri, support.uri])
      expect(links?.[1]).toMatchObject({
        uri: support.uri,
        cid: support.cid,
        url: 'https://ko-fi.com/linky',
        title: 'Tip jar',
      })
    })

    it('leaves out a link that was taken down', async ({
      network,
      links: { getLinks },
    }) => {
      const before = await getLinks()
      const takenDown = before?.[0]?.uri
      assert(takenDown)
      await network.bsky.ctx.dataplane.takedownRecord({
        recordUri: takenDown,
      })
      const links = await getLinks()
      expect(links?.map((link) => link.uri)).toEqual(
        before?.slice(1).map((link) => link.uri),
      )
    })

    it('still returns the profile when link records fail to load', async ({
      network,
      sc,
      links: { linky },
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      using getLinksSpy = vi.spyOn(
        network.bsky.ctx.dataplane,
        'getProfileLinkRecords',
      )
      getLinksSpy.mockRejectedValueOnce(new Error('dataplane unavailable'))
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: linky },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.did).toEqual(linky)
      expect(data.links).toBeUndefined()
    })

    it("does not show another profile's link when profiles are fetched together", async ({
      network,
      sc,
      links: { linky, createLink },
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await sc.createAccount('pinto', {
        handle: 'pinto.test',
        email: 'pinto@test.com',
        password: 'pinto-pass',
      })
      const pinto = sc.dids.pinto
      const pintos = await createLink(pinto, 'https://pinto.example')
      await updateProfile(sc, pinto, { displayName: 'pinto', links: [pintos] })
      const own = await createLink(linky, 'https://linky.example')
      await updateProfile(sc, linky, {
        displayName: 'links',
        links: [own, pintos],
      })
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfiles(
        { actors: [linky, pinto] },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfiles,
          ),
        },
      )
      const linkUris = (did: string) =>
        data.profiles
          .find((profile) => profile.did === did)
          ?.links?.map((link) => link.uri)
      expect(linkUris(linky)).toEqual([own.uri])
      expect(linkUris(pinto)).toEqual([pintos.uri])
    })

    it('exposes labels applied to a link', async ({
      network,
      sc,
      links: { linky, createLink, getLinks },
    }) => {
      const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
      const labeled = await createLink(linky, 'https://labeled.example')
      const unlabeled = await createLink(linky, 'https://unlabeled.example')
      await updateProfile(sc, linky, {
        displayName: 'links',
        links: [labeled, unlabeled],
      })
      await createLabel(network, {
        uri: labeled.uri,
        cid: labeled.cid,
        val: 'spam',
      })
      await network.processAll()

      const links = await getLinks(labelerDid)
      expect(links?.map((link) => link.uri)).toEqual([
        labeled.uri,
        unlabeled.uri,
      ])
      expect(links?.[0].labels?.map((l) => [l.uri, l.val, l.src])).toEqual([
        [labeled.uri, 'spam', labelerDid],
      ])
      expect(links?.[1].labels).toEqual([])
    })

    it('exposes self-labels saved on a link', async ({
      network,
      sc,
      links: { linky, createLink, getLinks },
    }) => {
      const selfLabeled = await createLink(
        linky,
        'https://self-labeled.example',
        undefined,
        ['porn'],
      )
      const unlabeled = await createLink(linky, 'https://plain.example')
      await updateProfile(sc, linky, {
        displayName: 'links',
        links: [selfLabeled, unlabeled],
      })
      await network.processAll()

      const links = await getLinks()
      expect(links?.map((link) => link.uri)).toEqual([
        selfLabeled.uri,
        unlabeled.uri,
      ])
      expect(
        links?.[0].labels?.map((l) => [l.src, l.uri, l.cid, l.val]),
      ).toEqual([[linky, selfLabeled.uri, selfLabeled.cid, 'porn']])
      expect(links?.[1].labels).toEqual([])
    })

    it('returns hydrated labels followed by self-labels', async ({
      network,
      sc,
      links: { linky, createLink, getLinks },
    }) => {
      const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
      const both = await createLink(linky, 'https://both.example', undefined, [
        'gore',
      ])
      await updateProfile(sc, linky, { displayName: 'links', links: [both] })
      await createLabel(network, { uri: both.uri, cid: both.cid, val: 'spam' })
      await network.processAll()

      const links = await getLinks(labelerDid)
      expect(
        links?.[0].labels?.map((l) => [l.src, l.uri, l.cid, l.val]),
      ).toEqual([
        [labelerDid, both.uri, both.cid, 'spam'],
        [linky, both.uri, both.cid, 'gore'],
      ])
    })

    it('omits only the link with an actionable takedown label', async ({
      network,
      sc,
      links: { linky, createLink, getLinks },
    }) => {
      const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
      const kept = await createLink(linky, 'https://kept.example')
      const removed = await createLink(linky, 'https://removed.example')
      await updateProfile(sc, linky, {
        displayName: 'links',
        links: [removed, kept],
      })
      await createLabel(network, {
        uri: removed.uri,
        cid: removed.cid,
        val: '!takedown',
      })
      await network.processAll()

      const links = await getLinks(`${labelerDid};redact`)
      expect(links?.map((link) => link.uri)).toEqual([kept.uri])

      // Without redact authority the label is shown but does not hide the link.
      const unredacted = await getLinks(labelerDid)
      expect(unredacted?.map((link) => link.uri)).toEqual([
        removed.uri,
        kept.uri,
      ])
    })
  })

  describe('germ', () => {
    const germDeclaration: ComGermnetworkDeclaration.Main = {
      $type: ids.ComGermnetworkDeclaration,
      version: '0.1.0',
      currentKey: new Uint8Array([0o01, 0o02, 0o03]),
      messageMe: {
        messageMeUrl: 'https://chat.example.com/start-conversation',
        showButtonTo: 'everyone',
      },
    }

    it(`omits germ record if doesn't exist`, async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.associated?.germ).toBeUndefined()
    })

    it('returns germ record if it does exist', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      await sc.agent.com.atproto.repo.createRecord(
        {
          repo: bob,
          collection: ids.ComGermnetworkDeclaration,
          rkey: 'self',
          record: germDeclaration,
        },
        {
          headers: sc.getHeaders(bob),
          encoding: 'application/json',
        },
      )
      await network.processAll()

      const { data } = await agent.api.app.bsky.actor.getProfile(
        { actor: bob },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      expect(data.associated?.germ?.showButtonTo).toEqual('everyone')
      expect(forSnapshot(data.associated?.germ)).toMatchSnapshot()
    })
  })

  it('filters out Go zero-value dates from dataplane', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    using getActorsSpy = vi.spyOn(network.bsky.ctx.dataplane, 'getActors')

    getActorsSpy.mockImplementationOnce(async (req) => {
      const result = await network.bsky.ctx.dataplane.getActors(req)

      // Inject a Go zero-value date (0001-01-01 00:00:00 UTC)
      if (result.actors.length > 0 && result.actors[0]) {
        const actor = result.actors[0]
        const goZeroDate = new Date(-62135596800000)
        actor.createdAt = Timestamp.fromDate(goZeroDate)
      }

      return result
    })

    const { data } = await agent.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(bob, ids.AppBskyActorGetProfile),
      },
    )

    // The hydration layer filters Go zero-values out
    expect(data.createdAt).toBeUndefined()
  })
})

async function updateProfile(
  sc: SeedClient<TestNetwork>,
  did: DidString,
  record: Record<string, unknown>,
) {
  const pdsAgent = sc.network.pds.getAgent()
  return await pdsAgent.api.com.atproto.repo.putRecord(
    {
      repo: did,
      collection: ids.AppBskyActorProfile,
      rkey: 'self',
      record,
    },
    { headers: sc.getHeaders(did), encoding: 'application/json' },
  )
}

const createLabel = async (
  network: TestNetwork,
  opts: {
    src?: string
    uri: string
    cid: string
    val: string
    exp?: string
  },
) => {
  await network.bsky.db.db
    .insertInto('label')
    .values({
      uri: opts.uri,
      cid: opts.cid,
      val: opts.val,
      cts: new Date().toISOString(),
      exp: opts.exp ?? null,
      neg: false,
      src: opts.src ?? network.bsky.ctx.cfg.labelsFromIssuerDids[0],
    })
    .execute()
}
