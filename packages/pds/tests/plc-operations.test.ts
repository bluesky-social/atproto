import fs from 'node:fs/promises'
import * as plc from '@did-plc/lib'
import { assert, describe, expect, vi } from 'vitest'
import { check } from '@atproto/common'
import { Secp256k1Keypair } from '@atproto/crypto'
import { basicSeed } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { noAppViewTestWithSeed } from './_fixtures.js'

const it = noAppViewTestWithSeed(basicSeed)
  .extend('sampleKey', { scope: 'file' }, async () =>
    (await Secp256k1Keypair.create()).did(),
  )
  // Catch-all: never actually send, but keep recording calls for assertions.
  .extend('sendMailMock', { scope: 'file', auto: true }, ({ network }) =>
    vi
      .spyOn(network.pds.ctx.mailer.transporter, 'sendMail')
      .mockImplementation(async () => {}),
  )
  // Signs PLC operations with the server's rotation key, and submits them.
  .extend('plcOps', { scope: 'file' }, ({ network, sc }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()

    const signOp = async (did: string, op: Partial<plc.Operation>) => {
      const lastOp = await ctx.plcClient.getLastOp(did)
      if (check.is(lastOp, plc.def.tombstone)) {
        throw new Error('Did is tombstoned')
      }
      return plc.createUpdateOp(lastOp, ctx.plcRotationKey, (lastOp) => ({
        ...lastOp,
        rotationKeys: op.rotationKeys ?? lastOp.rotationKeys,
        alsoKnownAs: op.alsoKnownAs ?? lastOp.alsoKnownAs,
        verificationMethods:
          op.verificationMethods ?? lastOp.verificationMethods,
        services: op.services ?? lastOp.services,
      }))
    }

    const expectFailedOp = async (
      did: string,
      op: Partial<plc.Operation>,
      expectedErr?: string,
    ) => {
      const operation = await signOp(did, op)
      const attempt = agent.com.atproto.identity.submitPlcOperation(
        { operation },
        {
          encoding: 'application/json',
          headers: sc.getHeaders(sc.dids.alice),
        },
      )
      await expect(attempt).rejects.toThrow(expectedErr)
    }

    const setPublishedKem = async (did: string, kemKey: string | undefined) => {
      await ctx.plcClient.updateData(did, ctx.plcRotationKey, (data) => {
        const { atproto_kem: _, ...rest } = data.verificationMethods
        return {
          ...data,
          verificationMethods: kemKey ? { ...rest, atproto_kem: kemKey } : rest,
        }
      })
    }

    const submitWithKem = async (
      did: DidString,
      kemKey: string | undefined,
    ) => {
      const data = await ctx.plcClient.getDocumentData(did)
      const { atproto_kem: _, ...rest } = data.verificationMethods
      const operation = await signOp(did, {
        verificationMethods: kemKey ? { ...rest, atproto_kem: kemKey } : rest,
      })
      return agent.com.atproto.identity.submitPlcOperation(
        { operation },
        {
          encoding: 'application/json',
          headers: sc.getHeaders(did),
        },
      )
    }

    return { signOp, expectFailedOp, setPublishedKem, submitWithKem }
  })
  // What a test hands to the tests after it.
  .extend('signing', { scope: 'file' }, () => ({
    token: '',
    operation: undefined as any,
  }))
  // The KEM key the PDS holds for bob.
  .extend('ourKemKey', { scope: 'file' }, async ({ network, sc }) => {
    const kem = await network.pds.ctx.actorStore.kemKeypair(sc.dids.bob)
    assert(kem)
    return kem.did()
  })
  // carol, as a pre-feature account: no kem_key file and nothing published in
  // PLC.
  .extend('carol', { scope: 'file' }, async ({ network, sc }) => {
    const ctx = network.pds.ctx
    const carol = sc.accounts[sc.dids.carol]
    const { kemKeyLocation } = await ctx.actorStore.getLocation(carol.did)
    await fs.rm(kemKeyLocation, { force: true })
    expect(await ctx.actorStore.kemKeypair(carol.did)).toBeUndefined()
    await ctx.plcClient.updateData(carol.did, ctx.plcRotationKey, (data) => {
      const { atproto_kem: _, ...rest } = data.verificationMethods
      return { ...data, verificationMethods: rest }
    })
    return carol
  })

describe('plc operations', () => {
  it.beforeEach(({ sendMailMock }) => {
    sendMailMock.mockClear()
  })

  it("prevents submitting an operation that removes the server's rotation key", async ({
    sc,
    sampleKey,
    plcOps: { expectFailedOp },
  }) => {
    const alice = sc.accounts[sc.dids.alice]
    await expectFailedOp(
      alice.did,
      { rotationKeys: [sampleKey] },
      "Rotation keys do not include server's rotation key",
    )
  })

  it('prevents submitting an operation that incorrectly sets the signing key', async ({
    sc,
    sampleKey,
    plcOps: { expectFailedOp },
  }) => {
    const alice = sc.accounts[sc.dids.alice]
    await expectFailedOp(
      alice.did,
      {
        verificationMethods: {
          atproto: sampleKey,
        },
      },
      'Incorrect signing key',
    )
  })

  it('prevents submitting an operation that incorrectly sets the handle', async ({
    sc,
    plcOps: { expectFailedOp },
  }) => {
    const alice = sc.accounts[sc.dids.alice]
    await expectFailedOp(
      alice.did,
      {
        alsoKnownAs: ['at://new-alice.test'],
      },
      'Incorrect handle in alsoKnownAs',
    )
  })

  it('prevents submitting an operation that incorrectly sets the pds endpoint', async ({
    sc,
    plcOps: { expectFailedOp },
  }) => {
    const alice = sc.accounts[sc.dids.alice]
    await expectFailedOp(
      alice.did,
      {
        services: {
          atproto_pds: {
            type: 'AtprotoPersonalDataServer',
            endpoint: 'https://example.com',
          },
        },
      },
      'Incorrect endpoint on atproto_pds service',
    )
  })

  it('prevents submitting an operation that incorrectly sets the pds service type', async ({
    network,
    sc,
    plcOps: { expectFailedOp },
  }) => {
    const ctx = network.pds.ctx
    const alice = sc.accounts[sc.dids.alice]
    await expectFailedOp(
      alice.did,
      {
        services: {
          atproto_pds: {
            type: 'NotAPersonalDataServer',
            endpoint: ctx.cfg.service.publicUrl,
          },
        },
      },
      'Incorrect type on atproto_pds service',
    )
  })

  it('does not allow signing plc operation without a token', async ({
    network,
    sc,
    sampleKey,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const attempt = agent.com.atproto.identity.signPlcOperation(
      {
        rotationKeys: [sampleKey],
      },
      { encoding: 'application/json', headers: sc.getHeaders(alice.did) },
    )
    await expect(attempt).rejects.toThrow(
      'email confirmation token required to sign PLC operations',
    )
  })

  it('requests a plc signature', async ({
    network,
    sc,
    sendMailMock,
    signing,
  }) => {
    const agent = network.pds.getAgent()
    const ctx = network.pds.ctx
    const alice = sc.accounts[sc.dids.alice]
    using sendPlcOperationMock = vi.spyOn(ctx.mailer, 'sendPlcOperation')

    await agent.api.com.atproto.identity.requestPlcOperationSignature(
      undefined,
      {
        headers: sc.getHeaders(alice.did),
      },
    )
    expect(sendPlcOperationMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    const [params] = sendPlcOperationMock.mock.lastCall!
    expect(params).toEqual({
      token: expect.any(String),
    })

    const [mail] = sendMailMock.mock.lastCall!
    expect(mail.to).toEqual(alice.email)
    expect(mail.subject).toBe(
      `Your Development PDS PLC update code is ${params.token}`,
    )
    expect(mail.html).toContain('PLC update requested')

    signing.token = params.token
  })

  it('does not sign a plc operation with a bad token', async ({
    network,
    sc,
    sampleKey,
  }) => {
    const agent = network.pds.getAgent()
    const alice = sc.accounts[sc.dids.alice]
    const attempt = agent.api.com.atproto.identity.signPlcOperation(
      {
        token: '123456',
        rotationKeys: [sampleKey],
      },
      { encoding: 'application/json', headers: sc.getHeaders(alice.did) },
    )
    await expect(attempt).rejects.toThrow('Token is invalid')
  })

  it('signs a plc operation with a valid token', async ({
    network,
    sc,
    sampleKey,
    signing,
  }) => {
    const agent = network.pds.getAgent()
    const ctx = network.pds.ctx
    const alice = sc.accounts[sc.dids.alice]
    const res = await agent.api.com.atproto.identity.signPlcOperation(
      {
        token: signing.token,
        rotationKeys: [sampleKey, ctx.plcRotationKey.did()],
      },
      { encoding: 'application/json', headers: sc.getHeaders(alice.did) },
    )
    const currData = await ctx.plcClient.getDocumentData(alice.did)
    expect(res.data.operation['alsoKnownAs']).toEqual(currData.alsoKnownAs)
    expect(res.data.operation['verificationMethods']).toEqual(
      currData.verificationMethods,
    )
    expect(res.data.operation['services']).toEqual(currData.services)
    expect(res.data.operation['rotationKeys']).toEqual([
      sampleKey,
      ctx.plcRotationKey.did(),
    ])
    signing.operation = res.data.operation
  })

  it('submits a valid operation', async ({
    network,
    sc,
    sampleKey,
    signing,
  }) => {
    const agent = network.pds.getAgent()
    const ctx = network.pds.ctx
    const alice = sc.accounts[sc.dids.alice]
    await agent.com.atproto.identity.submitPlcOperation(
      { operation: signing.operation },
      {
        encoding: 'application/json',
        headers: sc.getHeaders(alice.did),
      },
    )
    const didData = await ctx.plcClient.getDocumentData(alice.did)
    expect(didData.rotationKeys).toEqual([sampleKey, ctx.plcRotationKey.did()])
  })

  it('emits an identity event after a valid operation', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const alice = sc.accounts[sc.dids.alice]
    const lastEvt = await ctx.sequencer.db.db
      .selectFrom('repo_seq')
      .selectAll()
      .orderBy('repo_seq.seq', 'desc')
      .limit(1)
      .executeTakeFirst()
    assert(lastEvt)
    expect(lastEvt.did).toBe(alice.did)
    expect(lastEvt.eventType).toBe('identity')
  })

  describe('kem key', () => {
    it('accepts an op without a kem key when none is published', async ({
      network,
      sc,
      plcOps: { setPublishedKem, submitWithKem },
    }) => {
      const ctx = network.pds.ctx
      const bob = sc.accounts[sc.dids.bob]
      await setPublishedKem(bob.did, undefined)
      await submitWithKem(bob.did, undefined)
      const data = await ctx.plcClient.getDocumentData(bob.did)
      expect(data.verificationMethods.atproto_kem).toBeUndefined()
    })

    it('rejects an op that removes the published kem key', async ({
      sc,
      ourKemKey,
      plcOps: { setPublishedKem, submitWithKem },
    }) => {
      const bob = sc.accounts[sc.dids.bob]
      await setPublishedKem(bob.did, ourKemKey)
      await expect(submitWithKem(bob.did, undefined)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Operation would remove the KEM key',
      })
    })

    it('accepts an op naming our kem key', async ({
      network,
      sc,
      ourKemKey,
      plcOps: { setPublishedKem, submitWithKem },
    }) => {
      const ctx = network.pds.ctx
      const bob = sc.accounts[sc.dids.bob]
      await setPublishedKem(bob.did, ourKemKey)
      await submitWithKem(bob.did, ourKemKey)
      const data = await ctx.plcClient.getDocumentData(bob.did)
      expect(data.verificationMethods.atproto_kem).toBe(ourKemKey)
    })

    it('rejects an op naming another kem key', async ({
      sc,
      sampleKey,
      plcOps: { submitWithKem },
    }) => {
      const bob = sc.accounts[sc.dids.bob]
      await expect(submitWithKem(bob.did, sampleKey)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Incorrect KEM key',
      })
    })

    describe('once the migration is complete', () => {
      it.beforeAll(({ network }) => {
        const ctx = network.pds.ctx
        const restore = ctx.cfg.spacesMigration.state
        ctx.cfg.spacesMigration.state = 'complete'
        return () => {
          ctx.cfg.spacesMigration.state = restore
        }
      })

      it('requires our kem key without reading the published one', async ({
        network,
        sc,
        plcOps: { signOp, setPublishedKem },
      }) => {
        const agent = network.pds.getAgent()
        const ctx = network.pds.ctx
        const bob = sc.accounts[sc.dids.bob]
        // Even with none published, omitting the key is refused
        await setPublishedKem(bob.did, undefined)
        const data = await ctx.plcClient.getDocumentData(bob.did)
        const operation = await signOp(bob.did, {
          verificationMethods: data.verificationMethods,
        })
        using getDocumentData = vi.spyOn(ctx.plcClient, 'getDocumentData')
        await expect(
          agent.com.atproto.identity.submitPlcOperation(
            { operation },
            {
              encoding: 'application/json',
              headers: sc.getHeaders(bob.did),
            },
          ),
        ).rejects.toMatchObject({ error: 'IncorrectKemKey' })
        expect(getDocumentData).not.toHaveBeenCalled()
      })

      it('accepts an op naming our kem key', async ({
        network,
        sc,
        ourKemKey,
        plcOps: { submitWithKem },
      }) => {
        const ctx = network.pds.ctx
        const bob = sc.accounts[sc.dids.bob]
        await submitWithKem(bob.did, ourKemKey)
        const data = await ctx.plcClient.getDocumentData(bob.did)
        expect(data.verificationMethods.atproto_kem).toBe(ourKemKey)
      })
    })
  })

  describe('account without a stored kem key', () => {
    it('rejects an op naming a kem key', async ({
      carol,
      sampleKey,
      plcOps: { submitWithKem },
    }) => {
      await expect(submitWithKem(carol.did, sampleKey)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Incorrect KEM key',
      })
    })

    it('accepts an op omitting the kem key', async ({
      network,
      carol,
      plcOps: { submitWithKem },
    }) => {
      const ctx = network.pds.ctx
      await submitWithKem(carol.did, undefined)
      const data = await ctx.plcClient.getDocumentData(carol.did)
      expect(data.verificationMethods.atproto_kem).toBeUndefined()
    })
  })
})
