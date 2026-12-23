import { describe, expect } from 'vitest'
import { type TestNetwork, usersSeed } from '@atproto/dev-env'
import { app, com } from '../src/lexicons/index.js'
import { networkTestWithSeed } from './_fixtures.js'

const it = networkTestWithSeed(async (sc) => {
  await usersSeed(sc)
  const { network } = sc
  const { alice, bob, carol } = sc.dids
  const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
  await createLabel(network, { src: alice, uri: carol, cid: '', val: 'spam' })
  await createLabel(network, {
    src: bob,
    uri: carol,
    cid: '',
    val: 'impersonation',
  })
  await createLabel(network, {
    src: labelerDid,
    uri: carol,
    cid: '',
    val: 'misleading',
  })
})

describe('label hydration', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('returns the same labels through the PDS and for Ozone', async ({
    network,
    sc,
  }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    const params = { uriPatterns: [carol], sources: [alice] }
    const { data } = await pdsAgent.api.com.atproto.label.queryLabels(params, {
      headers: sc.getHeaders(bob),
    })
    expect(data.labels?.length).toBe(1)
    expect(data.labels?.[0].src).toBe(alice)
    expect(data.labels?.[0].val).toBe('spam')

    const client = network.bsky.getClient()
    const { queryLabels } = com.atproto.label
    await expect(
      client.call(
        queryLabels,
        params,
        await network.ozone.ctx.appviewAuth(queryLabels.$lxm),
      ),
    ).resolves.toEqual(data)
    await expect(
      client.call(
        queryLabels,
        params,
        await network.ozone.ctx.appviewAuth(app.bsky.labeler.getServices.$lxm),
      ),
    ).rejects.toMatchObject({ status: 401, error: 'BadJwtLexiconMethod' })
  })

  it('returns labels from supplied labelers as param', async ({
    network,
    sc,
  }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    const labelerDid = network.bsky.ctx.cfg.labelsFromIssuerDids[0]
    const { data } = await pdsAgent.api.com.atproto.label.queryLabels(
      { uriPatterns: [carol], sources: [alice, labelerDid] },
      {
        headers: sc.getHeaders(bob),
      },
    )
    expect(data.labels?.length).toBe(2)
    expect(data.labels?.find((l) => l.src === alice)?.val).toEqual('spam')
    expect(data.labels?.find((l) => l.src === labelerDid)?.val).toEqual(
      'misleading',
    )
  })
})

const createLabel = async (
  network: TestNetwork,
  opts: {
    src?: string
    uri: string
    cid: string
    val: string
  },
) => {
  await network.bsky.db.db
    .insertInto('label')
    .values({
      uri: opts.uri,
      cid: opts.cid,
      val: opts.val,
      cts: new Date().toISOString(),
      exp: null,
      neg: false,
      src: opts.src ?? network.bsky.ctx.cfg.labelsFromIssuerDids[0],
    })
    .execute()
}
