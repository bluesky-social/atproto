import { describe, expect } from 'vitest'
import { decodeJwtUnverified } from '@atproto/jwk'
import { com } from '../src/lexicons/index.js'
import { noAppViewTest } from './_fixtures.js'

const it = noAppViewTest.extend(
  'alice',
  { scope: 'file' },
  async ({ network }) => {
    const agent = network.pds.getAgent()
    const session = await agent.createAccount({
      handle: 'alice.test',
      email: 'alice@test.com',
      password: 'alice-pass',
    })
    return { agent, did: session.data.did }
  },
)

describe('com.atproto.server.getServiceAuth', () => {
  it('issues a token whose aud matches a bare-DID input', async ({
    network,
    alice: { agent, did: aliceDid },
  }) => {
    const pdsDid = network.pds.ctx.cfg.service.did
    const res = await agent.api.com.atproto.server.getServiceAuth({
      aud: pdsDid,
      lxm: 'com.atproto.server.describeServer',
    })
    const decoded = decodeJwtUnverified(res.data.token).payload
    expect(decoded.aud).toBe(pdsDid)
    expect(decoded.iss).toBe(aliceDid)
    expect(decoded.lxm).toBe('com.atproto.server.describeServer')
  })

  it('issues a token whose aud matches a combined did#serviceId input', async ({
    network,
    alice: { agent, did: aliceDid },
  }) => {
    const pdsDid = network.pds.ctx.cfg.service.did
    const aud = `${pdsDid}#atproto_pds`
    const res = await agent.api.com.atproto.server.getServiceAuth({
      aud,
      lxm: 'com.atproto.server.describeServer',
    })
    const decoded = decodeJwtUnverified(res.data.token).payload
    expect(decoded.aud).toBe(aud)
    expect(decoded.iss).toBe(aliceDid)
    expect(decoded.lxm).toBe('com.atproto.server.describeServer')
  })

  it('rejects malformed aud with InvalidRequest', async ({
    alice: { agent },
  }) => {
    const attempt = agent.api.com.atproto.server.getServiceAuth({
      aud: 'not-a-did',
      lxm: 'com.atproto.server.describeServer',
    })
    await expect(attempt).rejects.toThrow(
      /aud must be a valid atproto DID or did#serviceId reference/,
    )
  })

  it('rejects an aud with a non-atproto DID method', async ({
    alice: { agent },
  }) => {
    const attempt = agent.api.com.atproto.server.getServiceAuth({
      aud: 'did:foo:bar',
      lxm: 'com.atproto.server.describeServer',
    })
    await expect(attempt).rejects.toThrow(
      /aud must be a valid atproto DID or did#serviceId reference/,
    )
  })

  it('rejects an aud with empty fragment', async ({
    network,
    alice: { agent },
  }) => {
    const pdsDid = network.pds.ctx.cfg.service.did
    const attempt = agent.api.com.atproto.server.getServiceAuth({
      aud: `${pdsDid}#`,
      lxm: 'com.atproto.server.describeServer',
    })
    await expect(attempt).rejects.toThrow(
      /aud must be a valid atproto DID or did#serviceId reference/,
    )
  })

  it.for([
    com.atproto.server.getSession.$lxm,
    com.atproto.server.getSession.$lxm.toUpperCase(),
  ])(
    'rejects service auth for protected method %s',
    async (lxm, { network, alice: { agent } }) => {
      const pdsDid = network.pds.ctx.cfg.service.did
      const attempt = agent.api.com.atproto.server.getServiceAuth({
        aud: pdsDid,
        lxm,
      })
      await expect(attempt).rejects.toThrow(
        `cannot request a service auth token for the following protected method: ${lxm}`,
      )
    },
  )
})
