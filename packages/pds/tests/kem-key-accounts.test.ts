import { describe, expect, test } from 'vitest'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { rotateKeys } from '../src/scripts/rotate-keys.js'

const it = test
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend('pds', { scope: 'file' }, async ({ plc }, { onCleanup }) => {
    const pds = await TestPds.create({ didPlcUrl: plc.url })
    onCleanup(() => pds.close())
    return pds
  })
  .extend('kemKeys', { scope: 'file' }, ({ pds }) => {
    const publishedKem = async (did: string) => {
      const { verificationMethods } =
        await pds.ctx.plcClient.getDocumentData(did)
      return verificationMethods.atproto_kem
    }

    const makeAccount = async (name: string) => {
      const res = await pds.getAgent().com.atproto.server.createAccount({
        email: `${name}@test.com`,
        handle: `${name}.test`,
        password: 'hunter2',
      })
      return res.data
    }

    const rotate = (did: string) =>
      rotateKeys(
        {
          sequencer: pds.ctx.sequencer,
          actorStore: pds.ctx.actorStore,
          plcClient: pds.ctx.plcClient,
          plcRotationKey: pds.ctx.plcRotationKey,
        },
        [did],
      )

    const setKem = (did: string, kem: string | undefined) =>
      pds.ctx.plcClient.updateData(did, pds.ctx.plcRotationKey, (op) => {
        const { atproto_kem: _, ...rest } = op.verificationMethods
        return {
          ...op,
          verificationMethods: kem ? { ...rest, atproto_kem: kem } : rest,
        }
      })

    return { publishedKem, makeAccount, rotate, setKem }
  })

describe('kem keys for new accounts', () => {
  it("publishes the kem key in a new account's genesis op", async ({
    pds,
    kemKeys: { publishedKem, makeAccount },
  }) => {
    const { did } = await makeAccount('genesis')
    const kem = await pds.ctx.actorStore.kemKeypair(did as DidString)
    expect(kem).toBeDefined()
    expect(await publishedKem(did)).toBe(kem?.did())
    const log = await pds.ctx.plcClient.getOperationLog(did)
    expect(log).toHaveLength(1)
  })

  it('publishes the kem key for an OAuth sign-up', async ({
    pds,
    kemKeys: { publishedKem },
  }) => {
    const store = (pds.ctx.oauthProvider as any).accountManager.store
    const account = await store.createAccount({
      locale: 'en',
      handle: 'oauthkem.test',
      email: 'oauthkem@test.com',
      password: 'hunter2hunter2',
    })
    const kem = await pds.ctx.actorStore.kemKeypair(account.did)
    expect(kem).toBeDefined()
    expect(await publishedKem(account.did)).toBe(kem?.did())
  })

  it('recommends the kem key in did credentials', async ({
    pds,
    kemKeys: { makeAccount },
  }) => {
    const { did, accessJwt } = await makeAccount('recommend')
    const kem = await pds.ctx.actorStore.kemKeypair(did as DidString)
    const res = await pds
      .getAgent()
      .com.atproto.identity.getRecommendedDidCredentials(undefined, {
        headers: { authorization: `Bearer ${accessJwt}` },
      })
    expect(res.data.verificationMethods).toMatchObject({
      atproto: (await pds.ctx.actorStore.keypair(did as DidString)).did(),
      atproto_kem: kem?.did(),
    })
  })

  describe('rotate-keys', () => {
    it('republishes the signing key and keeps the kem key', async ({
      pds,
      kemKeys: { makeAccount, rotate },
    }) => {
      const { did } = await makeAccount('rotatesign')
      const kem = await pds.ctx.actorStore.kemKeypair(did as DidString)
      const stray = await Secp256k1Keypair.create()
      await pds.ctx.plcClient.updateAtprotoSigningKey(
        did,
        pds.ctx.plcRotationKey,
        stray.did(),
      )
      await rotate(did)
      const { verificationMethods } =
        await pds.ctx.plcClient.getDocumentData(did)
      expect(verificationMethods.atproto).toBe(
        (await pds.ctx.actorStore.keypair(did as DidString)).did(),
      )
      expect(verificationMethods.atproto_kem).toBe(kem?.did())
    })

    it('publishes the local kem key when the doc has none', async ({
      pds,
      kemKeys: { publishedKem, makeAccount, rotate, setKem },
    }) => {
      const { did } = await makeAccount('rotatenone')
      const kem = await pds.ctx.actorStore.kemKeypair(did as DidString)
      await setKem(did, undefined)
      expect(await publishedKem(did)).toBeUndefined()
      await rotate(did)
      expect(await publishedKem(did)).toBe(kem?.did())
    })

    it('replaces a different published kem key with the local one', async ({
      pds,
      kemKeys: { publishedKem, makeAccount, rotate, setKem },
    }) => {
      const { did } = await makeAccount('rotatediff')
      const kem = await pds.ctx.actorStore.kemKeypair(did as DidString)
      const other = await P256Keypair.create()
      await setKem(did, other.did())
      expect(await publishedKem(did)).toBe(other.did())
      await rotate(did)
      expect(await publishedKem(did)).toBe(kem?.did())
    })

    it('does not write a PLC op when the doc is up to date', async ({
      pds,
      kemKeys: { makeAccount, rotate },
    }) => {
      const { did } = await makeAccount('rotatenoop')
      const before = await pds.ctx.plcClient.getOperationLog(did)
      await rotate(did)
      const after = await pds.ctx.plcClient.getOperationLog(did)
      expect(after).toHaveLength(before.length)
    })
  })
})
