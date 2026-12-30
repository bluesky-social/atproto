import { describe, expect } from 'vitest'
import { ozoneTest } from './_fixtures.js'

const it = ozoneTest

describe('server', () => {
  it('preserves 404s.', async ({ network }) => {
    const { ozone } = network
    const response = await fetch(`${ozone.url}/unknown`)
    expect(response.status).toEqual(404)
  })

  it('healthcheck succeeds when database is available.', async ({
    network,
  }) => {
    const { ozone } = network
    const response = await fetch(`${ozone.url}/xrpc/_health`)
    expect(response.status).toEqual(200)
    await expect(response.json()).resolves.toEqual({ version: '0.0.0' })
  })

  it('healthcheck fails when database is unavailable.', async ({ network }) => {
    const { ozone } = network
    // stop the appview polling ozone's events and labels, which fails once the
    // db is closed
    await network.bsky.modEventSub.destroy()
    await network.bsky.labelSub.destroy()
    // destroy sequencer to release connection that would prevent the db from closing
    await ozone.ctx.sequencer.destroy()
    await ozone.ctx.db.close()

    const res = await fetch(`${ozone.url}/xrpc/_health`)

    expect(res.status).toEqual(503)
    await expect(res.json()).resolves.toEqual({
      version: '0.0.0',
      error: 'Service Unavailable',
    })
  })
})
