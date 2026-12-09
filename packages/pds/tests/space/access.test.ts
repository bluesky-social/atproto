import { describe, expect } from 'vitest'
import { type JwsKey, decodeJwtUnverified } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import { spaceHostAud } from '@atproto/space'
import type { UriString } from '@atproto/syntax'
import { com } from '../../src/lexicons/index.js'
import { MockClientApp, MockService, spaceTest } from '../_space.js'

const { personalspace, memberspace, managedspace } = com.atproto

type Answer = { status: number; body: unknown }

const it = spaceTest
  // An OAuth client app, and an attestation verifier on the PDS that can reach it.
  .extend(
    'clientApp',
    { scope: 'file' },
    async ({ network }, { onCleanup }) => {
      const clientApp = await MockClientApp.create()
      const installed = clientApp.installOn(network.pds)
      onCleanup(async () => {
        installed[Symbol.dispose]()
        await clientApp.close()
      })
      return clientApp
    },
  )
  // Spaces under each policy, and the attestations and managing apps they ask for.
  .extend(
    'access',
    { scope: 'file' },
    ({ network, sc, actors: { alice }, clientApp }) => {
      const attest = ({
        app = clientApp,
        signWith,
      }: { app?: MockClientApp; signWith?: JwsKey } = {}) =>
        app.attest(spaceHostAud(alice.did), { signWith })

      const memberspaceWith = (
        config: Parameters<typeof memberspace.policy.$build>[0],
      ) => sc.createSpace(alice, { policy: memberspace.policy.$build(config) })

      const allowingClientApp = () =>
        memberspaceWith({ publicRead: true, allowedApps: [clientApp.clientId] })

      const personalSpace = () =>
        sc.createSpace(alice, { policy: personalspace.policy.$build({}) })

      const managingApp = (respond: () => Answer) =>
        MockService.create(network, { serviceId: 'atproto_forum', respond })

      const answering = (access: { read: boolean; write: boolean }) =>
        managingApp(() => ({ status: 200, body: access }))

      const managedSpace = (app: MockService | string) =>
        sc.createSpace(alice, {
          policy: managedspace.policy.$build({
            managingApp: typeof app === 'string' ? app : app.serviceRef,
          }),
        })

      return {
        attest,
        memberspaceWith,
        allowingClientApp,
        personalSpace,
        managingApp,
        answering,
        managedSpace,
      }
    },
  )

describe('space access', () => {
  it("always admits the authority's account, whatever the policy", async ({
    sc,
    actors: { alice },
  }) => {
    for (const policy of [
      personalspace.policy.$build({}),
      managedspace.policy.$build({
        managingApp: 'did:web:unreachable.invalid#forum',
      }),
    ]) {
      const space = await sc.createSpace(alice, { policy })
      await sc.credentialFor(alice, space)
    }
  })

  describe('memberspace', () => {
    const OTHER_APP =
      'https://other.example.com/client-metadata.json' as UriString

    it('mints for anyone when read access is public, with or without a delegation token', async ({
      sc,
      actors: { carol },
      access: { memberspaceWith },
    }) => {
      const space = await memberspaceWith({ publicRead: true })
      await sc.credentialFor(carol, space)
      await sc.authorize(space)
    })

    it('hides the space from a non-member or a tokenless request when read access is not public', async ({
      sc,
      actors: { carol },
      access: { memberspaceWith },
    }) => {
      const space = await memberspaceWith({})
      await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      await expect(sc.authorize(space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('hides the space from a member without read access', async ({
      sc,
      actors: { alice, carol },
      access: { memberspaceWith },
    }) => {
      const space = await memberspaceWith({})
      await sc.putMember(alice, space, carol, { read: false, write: true })
      await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('hides the space before checking the app', async ({
      sc,
      actors: { carol },
      access: { memberspaceWith },
    }) => {
      const space = await memberspaceWith({ allowedApps: [OTHER_APP] })
      await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      await expect(sc.authorize(space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('refuses an unattested request when apps are restricted', async ({
      sc,
      access: { memberspaceWith },
    }) => {
      const space = await memberspaceWith({
        publicRead: true,
        allowedApps: [OTHER_APP],
      })
      await expect(sc.authorize(space)).rejects.toMatchObject({
        error: 'AppNotAuthorized',
      })
    })
  })

  describe('client attestation', () => {
    it('mints for an allow-listed app, with or without a delegation token', async ({
      sc,
      actors: { carol },
      access: { attest, allowingClientApp },
    }) => {
      const space = await allowingClientApp()
      await sc.credentialFor(carol, space, {
        clientAttestation: await attest(),
      })
      await sc.authorize(space, { clientAttestation: await attest() })
    })

    it("refuses an attestation not signed by the app's published key", async ({
      sc,
      clientApp,
      access: { attest, allowingClientApp },
    }) => {
      const space = await allowingClientApp()
      const forged = await attest({
        signWith: await generateKey(['ES256'], { kid: 'key-1' }),
      })
      await expect(
        sc.authorize(space, { clientAttestation: forged }),
      ).rejects.toMatchObject({
        error: 'InvalidClientAttestation',
        message: `Invalid client attestation for "${clientApp.clientId}"`,
      })
    })

    it('refuses an attestation addressed to another space host', async ({
      sc,
      actors: { bob },
      clientApp,
      access: { allowingClientApp },
    }) => {
      const space = await allowingClientApp()
      const misaddressed = await clientApp.attest(spaceHostAud(bob.did))
      await expect(
        sc.authorize(space, { clientAttestation: misaddressed }),
      ).rejects.toMatchObject({
        error: 'InvalidClientAttestation',
        message: `Invalid client attestation for "${clientApp.clientId}"`,
      })
    })

    it('refuses an app that is not allow-listed', async ({
      sc,
      access: { attest, allowingClientApp },
    }) => {
      await using other = await MockClientApp.create()
      const space = await allowingClientApp()
      await expect(
        sc.authorize(space, {
          clientAttestation: await attest({ app: other }),
        }),
      ).rejects.toMatchObject({ error: 'AppNotAuthorized' })
    })
  })

  describe('personalspace', () => {
    it('hides the space from anyone but the authority', async ({
      sc,
      actors: { carol },
      access: { personalSpace },
    }) => {
      const space = await personalSpace()
      await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      await expect(sc.authorize(space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('tracks no writer but the authority', async ({
      sc,
      actors: { alice, dan },
      access: { personalSpace },
    }) => {
      const space = await personalSpace()
      await sc.write(alice, space)
      // Dan may write to his own repo in the space, but the authority refuses
      // its notification.
      await sc.write(dan, space)

      expect(await sc.writers(space, alice)).toEqual([alice.did])
    })
  })

  describe('managedspace', () => {
    const { checkAccess } = managedspace

    const OUTAGE: Answer = { status: 500, body: { error: 'InternalError' } }

    const questions = (app: MockService) =>
      app.callsTo(checkAccess.$lxm).map((call) => call.body)

    it('asks the managing app, with service auth from the authority', async ({
      sc,
      actors: { alice, carol },
      access: { answering, managedSpace },
    }) => {
      await using app = await answering({ read: true, write: true })
      const space = await managedSpace(app)

      await sc.credentialFor(carol, space)
      expect(questions(app)).toEqual([{ space, repo: carol.did }])

      const [scheme, jwt] = app.callsTo(checkAccess.$lxm)[0].auth!.split(' ')
      expect(scheme).toBe('Bearer')
      expect(decodeJwtUnverified(jwt).payload).toMatchObject({
        iss: alice.did,
        aud: app.serviceRef,
        lxm: checkAccess.$lxm,
      })
    })

    it('asks the managing app about a tokenless request', async ({
      sc,
      access: { answering, managedSpace },
    }) => {
      await using app = await answering({ read: true, write: true })
      const space = await managedSpace(app)

      await sc.authorize(space)
      expect(questions(app)).toEqual([{ space }])
    })

    it('tells the managing app which client is asking', async ({
      sc,
      actors: { carol },
      clientApp,
      access: { attest, answering, managedSpace },
    }) => {
      await using app = await answering({ read: true, write: true })
      const space = await managedSpace(app)

      await sc.credentialFor(carol, space, {
        clientAttestation: await attest(),
      })
      expect(questions(app)).toEqual([
        { space, repo: carol.did, clientId: clientApp.clientId },
      ])
    })

    it('hides the space from a user the managing app declines', async ({
      sc,
      actors: { carol },
      access: { answering, managedSpace },
    }) => {
      await using app = await answering({ read: false, write: false })
      const space = await managedSpace(app)

      await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      await expect(sc.authorize(space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('fails with UpstreamFailure when the managing app errors or cannot be resolved', async ({
      sc,
      actors: { carol },
      access: { managingApp, managedSpace },
    }) => {
      await using app = await managingApp(() => OUTAGE)
      const failing = await managedSpace(app)
      const unresolvable = await managedSpace(
        'did:web:nonexistent.invalid#forum',
      )

      for (const space of [failing, unresolvable]) {
        await expect(sc.credentialFor(carol, space)).rejects.toMatchObject({
          error: 'UpstreamFailure',
        })
      }
    })

    it('records a writer the managing app admits, even one it does not let read', async ({
      sc,
      actors: { alice, dan },
      access: { answering, managedSpace },
    }) => {
      await using app = await answering({ read: false, write: true })
      const space = await managedSpace(app)

      await sc.write(dan, space)
      expect(await sc.writers(space, alice)).toEqual([dan.did])
      expect(questions(app)).toEqual([{ space, repo: dan.did }])

      await expect(sc.credentialFor(dan, space)).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
    })

    it('retries a write notification through a managing app outage', async ({
      sc,
      actors: { alice, bob },
      access: { managingApp, managedSpace },
    }) => {
      let answer = OUTAGE
      await using app = await managingApp(() => answer)
      const space = await managedSpace(app)

      await sc.write(bob, space)
      expect(await sc.writers(space, alice)).toEqual([])

      answer = { status: 200, body: { read: false, write: true } }
      await sc.retryNotifications(bob.pds)
      expect(await sc.writers(space, alice)).toEqual([bob.did])
    })
  })
})
