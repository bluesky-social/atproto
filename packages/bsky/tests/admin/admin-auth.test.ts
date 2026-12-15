import assert from 'node:assert'
import { describe, expect } from 'vitest'
import { type $Typed, ComAtprotoAdminDefs, ids } from '@atproto/api'
import { Secp256k1Keypair } from '@atproto/crypto'
import { createServiceAuthHeaders } from '@atproto/xrpc-server'
import { usersTest } from '../_fixtures.js'

const modServiceDid = 'did:example:mod'
const altModDid = 'did:example:alt'

const it = usersTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: {
        modServiceDid,
      },
    },
  )
  // Resolves the mod service's dids to this key, as both the account and the
  // labeler key. Every test relies on it, even one that signs with another key,
  // hence `auto`.
  .extend(
    'modServiceKey',
    { scope: 'file', auto: true },
    async ({ network }) => {
      const modServiceKey = await Secp256k1Keypair.create()
      const origResolve = network.bsky.dataplane.idResolver.did.resolve
      network.bsky.dataplane.idResolver.did.resolve = async function (
        did: string,
        forceRefresh?: boolean,
      ) {
        if (did === modServiceDid || did === altModDid) {
          return {
            '@context': [
              'https://www.w3.org/ns/did/v1',
              'https://w3id.org/security/multikey/v1',
              'https://w3id.org/security/suites/secp256k1-2019/v1',
            ],
            id: did,
            verificationMethod: ['atproto', 'atproto_label'].map((id) => ({
              id: `${did}#${id}`,
              type: 'Multikey',
              controller: did,
              publicKeyMultibase: modServiceKey.did().replace('did:key:', ''),
            })),
          }
        }
        return origResolve.call(this, did, forceRefresh)
      }
      return modServiceKey
    },
  )
  .extend(
    'repoSubject',
    { scope: 'file' },
    async ({ sc }): Promise<$Typed<ComAtprotoAdminDefs.RepoRef>> => ({
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.bob,
    }),
  )

describe('admin auth', () => {
  it('allows service auth requests from the configured appview did', async ({
    network,
    modServiceKey,
    repoSubject,
  }) => {
    const agent = network.bsky.getAgent()
    const bskyDid = network.bsky.ctx.cfg.serverDid
    const updateHeaders = await createServiceAuthHeaders({
      iss: `${modServiceDid}#atproto_labeler`,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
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
      iss: `${modServiceDid}#atproto_labeler`,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminGetSubjectStatus,
      keypair: modServiceKey,
    })
    const res = await agent.api.com.atproto.admin.getSubjectStatus(
      { did: repoSubject.did },
      getHeaders,
    )
    assert(ComAtprotoAdminDefs.isRepoRef(res.data.subject))
    expect(res.data.subject.did).toBe(repoSubject.did)
    expect(res.data.takedown?.applied).toBe(true)
  })

  it('does not allow requests signed with the mod service account key', async ({
    network,
    modServiceKey,
    repoSubject,
  }) => {
    const agent = network.bsky.getAgent()
    const bskyDid = network.bsky.ctx.cfg.serverDid
    const headers = await createServiceAuthHeaders({
      iss: modServiceDid,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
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

  it('does not allow requests from another did', async ({
    network,
    modServiceKey,
    repoSubject,
  }) => {
    const agent = network.bsky.getAgent()
    const bskyDid = network.bsky.ctx.cfg.serverDid
    const headers = await createServiceAuthHeaders({
      iss: `${altModDid}#atproto_labeler`,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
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

  it('does not allow requests from an authenticated user', async ({
    network,
    sc,
    repoSubject,
  }) => {
    const agent = network.bsky.getAgent()
    const bskyDid = network.bsky.ctx.cfg.serverDid
    const aliceKey = await network.pds.ctx.actorStore.keypair(sc.dids.alice)
    const headers = await createServiceAuthHeaders({
      iss: sc.dids.alice,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
      keypair: aliceKey,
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
  }) => {
    const agent = network.bsky.getAgent()
    const bskyDid = network.bsky.ctx.cfg.serverDid
    const badKey = await Secp256k1Keypair.create()
    const headers = await createServiceAuthHeaders({
      iss: `${modServiceDid}#atproto_labeler`,
      aud: bskyDid,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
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
    modServiceKey,
    repoSubject,
  }) => {
    const agent = network.bsky.getAgent()
    // repo subject is bob, so we set alice as the audience
    const headers = await createServiceAuthHeaders({
      iss: `${modServiceDid}#atproto_labeler`,
      aud: sc.dids.alice,
      lxm: ids.ComAtprotoAdminUpdateSubjectStatus,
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
