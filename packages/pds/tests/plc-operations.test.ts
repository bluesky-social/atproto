import assert from 'node:assert'
import fs from 'node:fs/promises'
import * as plc from '@did-plc/lib'
import { jest } from '@jest/globals'
import type { AtpAgent } from '@atproto/api'
import { check } from '@atproto/common'
import { Secp256k1Keypair } from '@atproto/crypto'
import {
  type Account,
  type SeedClient,
  TestNetworkNoAppView,
  basicSeed,
} from '@atproto/dev-env'
import type { AppContext } from '../src/index.js'

describe('plc operations', () => {
  let network: TestNetworkNoAppView
  let ctx: AppContext
  let agent: AtpAgent
  let sc: SeedClient

  let alice: Account

  let sampleKey: string
  let sendMailMock: jest.SpiedFunction<
    AppContext['mailer']['transporter']['sendMail']
  >

  beforeAll(async () => {
    network = await TestNetworkNoAppView.create({
      dbPostgresSchema: 'plc_operations',
    })
    ctx = network.pds.ctx

    sc = network.getSeedClient()
    agent = network.pds.getAgent()

    await basicSeed(sc)
    alice = sc.accounts[sc.dids.alice]
    await network.processAll()

    sampleKey = (await Secp256k1Keypair.create()).did()
    sendMailMock = jest
      .spyOn(ctx.mailer.transporter, 'sendMail')
      .mockImplementation(async () => {})
  })

  beforeEach(() => {
    // Catch-all: never actually send, but keep recording calls for assertions.
    sendMailMock.mockClear()
  })

  afterAll(async () => {
    await network?.close()
  })

  const signOp = async (did: string, op: Partial<plc.Operation>) => {
    const lastOp = await ctx.plcClient.getLastOp(did)
    if (check.is(lastOp, plc.def.tombstone)) {
      throw new Error('Did is tombstoned')
    }
    return plc.createUpdateOp(lastOp, ctx.plcRotationKey, (lastOp) => ({
      ...lastOp,
      rotationKeys: op.rotationKeys ?? lastOp.rotationKeys,
      alsoKnownAs: op.alsoKnownAs ?? lastOp.alsoKnownAs,
      verificationMethods: op.verificationMethods ?? lastOp.verificationMethods,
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
        headers: sc.getHeaders(alice.did),
      },
    )
    await expect(attempt).rejects.toThrow(expectedErr)
  }

  it("prevents submitting an operation that removes the server's rotation key", async () => {
    await expectFailedOp(
      alice.did,
      { rotationKeys: [sampleKey] },
      "Rotation keys do not include server's rotation key",
    )
  })

  it('prevents submitting an operation that incorrectly sets the signing key', async () => {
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

  it('prevents submitting an operation that incorrectly sets the handle', async () => {
    await expectFailedOp(
      alice.did,
      {
        alsoKnownAs: ['at://new-alice.test'],
      },
      'Incorrect handle in alsoKnownAs',
    )
  })

  it('prevents submitting an operation that incorrectly sets the pds endpoint', async () => {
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

  it('prevents submitting an operation that incorrectly sets the pds service type', async () => {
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

  it('does not allow signing plc operation without a token', async () => {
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

  let token: string

  it('requests a plc signature', async () => {
    using sendPlcOperationMock = jest.spyOn(ctx.mailer, 'sendPlcOperation')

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
    expect(mail.subject).toBe('PLC Update Operation Requested')
    expect(mail.html).toContain('PLC update requested')

    token = params.token
  })

  it('does not sign a plc operation with a bad token', async () => {
    const attempt = agent.api.com.atproto.identity.signPlcOperation(
      {
        token: '123456',
        rotationKeys: [sampleKey],
      },
      { encoding: 'application/json', headers: sc.getHeaders(alice.did) },
    )
    await expect(attempt).rejects.toThrow('Token is invalid')
  })

  it('rejects malformed verificationMethods and services without consuming the token', async () => {
    const sign = (body: Record<string, unknown>) =>
      agent.api.com.atproto.identity.signPlcOperation(
        { token, ...body },
        { encoding: 'application/json', headers: sc.getHeaders(alice.did) },
      )
    await expect(
      sign({ verificationMethods: { atproto: 'not-a-did-key' } }),
    ).rejects.toThrow('verificationMethods.atproto must start with "did:key:"')
    await expect(
      sign({
        services: { atproto_pds: { type: 'AtprotoPersonalDataServer' } },
      }),
    ).rejects.toThrow('services.atproto_pds.endpoint must be a string')
  })

  let operation: any

  it('signs a plc operation with a valid token', async () => {
    const res = await agent.api.com.atproto.identity.signPlcOperation(
      {
        token,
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
    operation = res.data.operation
  })

  it('submits a valid operation', async () => {
    await agent.com.atproto.identity.submitPlcOperation(
      { operation },
      {
        encoding: 'application/json',
        headers: sc.getHeaders(alice.did),
      },
    )
    const didData = await ctx.plcClient.getDocumentData(alice.did)
    expect(didData.rotationKeys).toEqual([sampleKey, ctx.plcRotationKey.did()])
  })

  it('emits an identity event after a valid operation', async () => {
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
    let bob: Account
    let ourKemKey: string

    beforeAll(async () => {
      bob = sc.accounts[sc.dids.bob]
      const kem = await ctx.actorStore.kemKeypair(bob.did)
      assert(kem)
      ourKemKey = kem.did()
    })

    const setPublishedKem = async (kemKey: string | undefined) => {
      await ctx.plcClient.updateData(bob.did, ctx.plcRotationKey, (data) => {
        const { atproto_kem: _, ...rest } = data.verificationMethods
        return {
          ...data,
          verificationMethods: kemKey ? { ...rest, atproto_kem: kemKey } : rest,
        }
      })
    }

    const submitWithKem = async (kemKey: string | undefined) => {
      const data = await ctx.plcClient.getDocumentData(bob.did)
      const { atproto_kem: _, ...rest } = data.verificationMethods
      const operation = await signOp(bob.did, {
        verificationMethods: kemKey ? { ...rest, atproto_kem: kemKey } : rest,
      })
      return agent.com.atproto.identity.submitPlcOperation(
        { operation },
        {
          encoding: 'application/json',
          headers: sc.getHeaders(bob.did),
        },
      )
    }

    it('accepts an op without a kem key when none is published', async () => {
      await setPublishedKem(undefined)
      await submitWithKem(undefined)
      const data = await ctx.plcClient.getDocumentData(bob.did)
      expect(data.verificationMethods.atproto_kem).toBeUndefined()
    })

    it('rejects an op that removes the published kem key', async () => {
      await setPublishedKem(ourKemKey)
      await expect(submitWithKem(undefined)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Operation would remove the KEM key',
      })
    })

    it('accepts an op naming our kem key', async () => {
      await setPublishedKem(ourKemKey)
      await submitWithKem(ourKemKey)
      const data = await ctx.plcClient.getDocumentData(bob.did)
      expect(data.verificationMethods.atproto_kem).toBe(ourKemKey)
    })

    it('rejects an op naming another kem key', async () => {
      await expect(submitWithKem(sampleKey)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Incorrect KEM key',
      })
    })

    describe('once the migration is complete', () => {
      const prevState = () => ctx.cfg.spacesMigration.state
      let restore: typeof ctx.cfg.spacesMigration.state

      beforeAll(() => {
        restore = prevState()
        ctx.cfg.spacesMigration.state = 'complete'
      })

      afterAll(() => {
        ctx.cfg.spacesMigration.state = restore
      })

      it('requires our kem key without reading the published one', async () => {
        // Even with none published, omitting the key is refused
        await setPublishedKem(undefined)
        const data = await ctx.plcClient.getDocumentData(bob.did)
        const operation = await signOp(bob.did, {
          verificationMethods: data.verificationMethods,
        })
        using getDocumentData = jest.spyOn(ctx.plcClient, 'getDocumentData')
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

      it('accepts an op naming our kem key', async () => {
        await submitWithKem(ourKemKey)
        const data = await ctx.plcClient.getDocumentData(bob.did)
        expect(data.verificationMethods.atproto_kem).toBe(ourKemKey)
      })
    })
  })

  describe('account without a stored kem key', () => {
    let carol: Account

    beforeAll(async () => {
      carol = sc.accounts[sc.dids.carol]
      // Pre-feature account: no kem_key file and nothing published in PLC.
      const { kemKeyLocation } = await ctx.actorStore.getLocation(carol.did)
      await fs.rm(kemKeyLocation, { force: true })
      expect(await ctx.actorStore.kemKeypair(carol.did)).toBeUndefined()
      await ctx.plcClient.updateData(carol.did, ctx.plcRotationKey, (data) => {
        const { atproto_kem: _, ...rest } = data.verificationMethods
        return { ...data, verificationMethods: rest }
      })
    })

    const submitWithKem = async (kemKey: string | undefined) => {
      const data = await ctx.plcClient.getDocumentData(carol.did)
      const { atproto_kem: _, ...rest } = data.verificationMethods
      const operation = await signOp(carol.did, {
        verificationMethods: kemKey ? { ...rest, atproto_kem: kemKey } : rest,
      })
      return agent.com.atproto.identity.submitPlcOperation(
        { operation },
        {
          encoding: 'application/json',
          headers: sc.getHeaders(carol.did),
        },
      )
    }

    it('rejects an op naming a kem key', async () => {
      await expect(submitWithKem(sampleKey)).rejects.toMatchObject({
        error: 'IncorrectKemKey',
        message: 'Incorrect KEM key',
      })
    })

    it('accepts an op omitting the kem key', async () => {
      await submitWithKem(undefined)
      const data = await ctx.plcClient.getDocumentData(carol.did)
      expect(data.verificationMethods.atproto_kem).toBeUndefined()
    })
  })
})
