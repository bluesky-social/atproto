import { describe, expect } from 'vitest'
import { type ToolsOzoneModerationSearchRepos, ids } from '@atproto/api'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { paginateAll } from './_util.js'

// @NOTE auto: the tests that only read `network` search the accounts this
// creates.
const it = networkTest.extend(
  'sc',
  { scope: 'file', auto: true },
  async ({ network }) => {
    const sc = network.getSeedClient()
    const modClient = network.ozone.getModClient()
    await Promise.all(
      (
        [
          'cara-wiegand69.test',
          'carlos6.test',
          'carolina-mcderm77.test',
          'paula.test',
          'pedro.test',
          'penelope.test',
          'peter.test',
          'preston.test',
          'alice.test',
          'bob.test',
          'daria.test',
          'elena.test',
          'frank.test',
          'greta.test',
          'henry.test',
          'sven70.test',
          'hilario84.test',
          'santa-hermann78.test',
          'dylan61.test',
          'preston-harris.test',
          'loyce95.test',
          'melyna-zboncak.test',
        ] as const
      ).map((handle) =>
        sc.createAccount(handle, {
          handle,
          password: 'password',
          email: `${handle}@bsky.app`,
        }),
      ),
    )
    await network.processAll()

    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids['cara-wiegand69.test'],
      },
    })
    await network.ozone.processAll()
    return sc
  },
)

describe('admin repo search view', () => {
  it('gives relevant results', async ({ network }) => {
    const agent = network.ozone.getAgent()
    const headers = await network.ozone.modHeaders(
      ids.ToolsOzoneModerationSearchRepos,
    )
    const result = await agent.api.tools.ozone.moderation.searchRepos(
      { term: 'car' },
      { headers },
    )

    const handles = result.data.repos.map((u) => u.handle)

    const shouldContain = [
      'cara-wiegand69.test', // Present despite repo takedown
      'carlos6.test',
      'carolina-mcderm77.test',
    ]

    shouldContain.forEach((handle) => expect(handles).toContain(handle))

    const shouldNotContain = [
      'sven70.test',
      'hilario84.test',
      'santa-hermann78.test',
      'dylan61.test',
      'preston-harris.test',
      'loyce95.test',
      'melyna-zboncak.test',
    ]

    shouldNotContain.forEach((handle) => expect(handles).not.toContain(handle))
  })

  it('finds repo by did', async ({ network, sc }) => {
    const agent = network.ozone.getAgent()
    const headers = await network.ozone.modHeaders(
      ids.ToolsOzoneModerationSearchRepos,
    )
    const term = sc.dids['cara-wiegand69.test']
    const res = await agent.api.tools.ozone.moderation.searchRepos(
      { term },
      { headers },
    )

    expect(res.data.repos.length).toEqual(1)
    expect(res.data.repos[0].did).toEqual(term)
  })

  it('paginates with term', async ({ network }) => {
    const agent = network.ozone.getAgent()
    const headers = await network.ozone.modHeaders(
      ids.ToolsOzoneModerationSearchRepos,
    )
    const results = (results: ToolsOzoneModerationSearchRepos.OutputSchema[]) =>
      results.flatMap((res) => res.repos)
    const paginator = async (cursor?: string) => {
      const res = await agent.api.tools.ozone.moderation.searchRepos(
        { term: 'p', cursor, limit: 3 },
        { headers },
      )
      return res.data
    }

    const paginatedAll = await paginateAll(paginator)
    paginatedAll.forEach((res) =>
      expect(res.repos.length).toBeLessThanOrEqual(3),
    )

    const full = await agent.api.tools.ozone.moderation.searchRepos(
      { term: 'p' },
      { headers },
    )

    expect(full.data.repos.length).toBeGreaterThan(3)
    expect(results(paginatedAll)).toEqual(results([full.data]))
  })

  it('paginates without term', async ({ network }) => {
    const agent = network.ozone.getAgent()
    const headers = await network.ozone.modHeaders(
      ids.ToolsOzoneModerationSearchRepos,
    )
    const results = (results: ToolsOzoneModerationSearchRepos.OutputSchema[]) =>
      results.flatMap((res) => res.repos)
    const paginator = async (cursor?: string) => {
      const res = await agent.api.tools.ozone.moderation.searchRepos(
        { cursor, limit: 3 },
        { headers },
      )
      return res.data
    }

    const paginatedAll = await paginateAll(paginator, 5)
    paginatedAll.forEach((res) =>
      expect(res.repos.length).toBeLessThanOrEqual(3),
    )

    const full = await agent.api.tools.ozone.moderation.searchRepos(
      { limit: 15 },
      { headers },
    )

    expect(results(paginatedAll)).toEqual(results([full.data]))
  })
})
