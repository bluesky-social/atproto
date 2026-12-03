import { describe, expect } from 'vitest'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import basicSeed from '../seeds/basic.js'

const it = seedTest(basicSeed, noAppViewTest)

describe('sync listing', () => {
  it('lists hosted repos in order of creation', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const res = await agent.api.com.atproto.sync.listRepos()
    const dids = res.data.repos.map((repo) => repo.did)
    expect(dids).toEqual([
      sc.dids.alice,
      sc.dids.bob,
      sc.dids.carol,
      sc.dids.dan,
    ])
    expect(res.data.repos.every((r) => r.active === true)).toBe(true)
  })

  it('paginates listed hosted repos', async ({ network }) => {
    const agent = network.pds.getAgent()
    const full = await agent.api.com.atproto.sync.listRepos()
    const pt1 = await agent.api.com.atproto.sync.listRepos({ limit: 2 })
    const pt2 = await agent.api.com.atproto.sync.listRepos({
      cursor: pt1.data.cursor,
    })
    expect([...pt1.data.repos, ...pt2.data.repos]).toEqual(full.data.repos)
  })
})
