import * as plc from '@did-plc/lib'
import { assert, describe, expect } from 'vitest'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import type { $Typed } from '@atproto/lex'
import { createServiceAuthHeaders } from '@atproto/xrpc-server'
import { com } from '../src/lexicons/index.js'
import usersSeed from './seeds/users.js'

const opAndDid = async (handle: string, key: Keypair) => {
  const op = await plc.signOperation(
    {
      type: 'plc_operation',
      alsoKnownAs: [handle],
      verificationMethods: {
        atproto: key.did(),
      },
      rotationKeys: [key.did()],
      services: {},
      prev: null,
    },
    key,
  )
  const did = await plc.didForCreateOp(op)
  return { op, did }
}

const it = noAppViewTest
  // kinda goofy but we need to know the dids before creating the testnet for the PDS's config
  .extend('modService', { scope: 'file' }, async () => {
    const modServiceKey = await Secp256k1Keypair.create()
    const modServiceInfo = await opAndDid('mod.test', modServiceKey)
    const altModInfo = await opAndDid('alt-mod.test', modServiceKey)
    return {
      modServiceKey,
      modServiceDid: modServiceInfo.did,
      altModDid: altModInfo.did,
      // Create both DIDs, once the network is up
      plcOps: [modServiceInfo, altModInfo],
    }
  })
  .extend('networkOptions', { scope: 'file' }, ({ modService }) => ({
    pds: {
      modServiceDid: modService.modServiceDid,
      modServiceUrl: 'https://mod.invalid',
    },
  }))
  .extend('sc', { scope: 'file' }, async ({ network, modService }) => {
    const plcClient = network.plc.getClient()
    for (const { did, op } of modService.plcOps) {
      await plcClient.sendOperation(did, op)
    }

    const sc = network.getSeedClient()
    await usersSeed(sc)
    await network.processAll()
    return sc
  })
  .extend('repoSubject', { scope: 'file' }, ({ sc }) => {
    const repoSubject: $Typed<com.atproto.admin.defs.RepoRef> = {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.bob,
    }
    return repoSubject
  })

describe('moderator auth', () => {
  it('allows service auth requests from the configured appview did', async ({
    network,
    repoSubject,
    modService: { modServiceDid, modServiceKey },
  }) => {
    const agent = network.pds.getAgent()
    const pdsDid = network.pds.ctx.cfg.service.did
    const updateHeaders = await createServiceAuthHeaders({
      iss: modServiceDid,
      aud: pdsDid,
      lxm: com.atproto.admin.updateSubjectStatus.$lxm,
      keypair: modServiceKey,
    })
    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        ...updateHeaders,
        encoding: 'application/json',
      },
    )

    const getHeaders = await createServiceAuthHeaders({
      iss: modServiceDid,
      aud: pdsDid,
      lxm: com.atproto.admin.getSubjectStatus.$lxm,
      keypair: modServiceKey,
    })
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      {
        did: repoSubject.did,
      },
      getHeaders,
    )
    assert(com.atproto.admin.defs.repoRef.$matches(res.data.subject))
    expect(res.data.subject.did).toBe(repoSubject.did)
    expect(res.data.takedown?.applied).toBe(true)
  })

  it('does not allow requests from another did', async ({
    network,
    repoSubject,
    modService: { altModDid, modServiceKey },
  }) => {
    const agent = network.pds.getAgent()
    const pdsDid = network.pds.ctx.cfg.service.did
    const headers = await createServiceAuthHeaders({
      iss: altModDid,
      aud: pdsDid,
      lxm: com.atproto.admin.updateSubjectStatus.$lxm,
      keypair: modServiceKey,
    })
    const attempt = agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        ...headers,
        encoding: 'application/json',
      },
    )
    await expect(attempt).rejects.toThrow('Untrusted issuer')
  })

  it('does not allow requests with a bad signature', async ({
    network,
    repoSubject,
    modService: { modServiceDid },
  }) => {
    const agent = network.pds.getAgent()
    const pdsDid = network.pds.ctx.cfg.service.did
    const badKey = await Secp256k1Keypair.create()
    const headers = await createServiceAuthHeaders({
      iss: modServiceDid,
      aud: pdsDid,
      lxm: com.atproto.admin.updateSubjectStatus.$lxm,
      keypair: badKey,
    })
    const attempt = agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        ...headers,
        encoding: 'application/json',
      },
    )
    await expect(attempt).rejects.toThrow(
      'jwt signature does not match jwt issuer',
    )
  })

  it('does not allow requests with a bad aud', async ({
    network,
    sc,
    repoSubject,
    modService: { modServiceDid, modServiceKey },
  }) => {
    const agent = network.pds.getAgent()
    // repo subject is bob, so we set alice as the audience
    const headers = await createServiceAuthHeaders({
      iss: modServiceDid,
      aud: sc.dids.alice,
      lxm: com.atproto.admin.updateSubjectStatus.$lxm,
      keypair: modServiceKey,
    })
    const attempt = agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: repoSubject,
        takedown: { applied: true, ref: 'test-repo' },
      },
      {
        ...headers,
        encoding: 'application/json',
      },
    )
    await expect(attempt).rejects.toThrow(
      'jwt audience does not match service did',
    )
  })
})
