import { describe, expect } from 'vitest'
import { TOOLS_OZONE_TEAM, ids } from '@atproto/api'
import { networkTest } from '@atproto/dev-infra/fixtures'

const it = networkTest.extend('getConfig', { scope: 'file' }, ({ network }) => {
  const agent = network.ozone.getAgent()
  return async (role: 'moderator' | 'admin' | 'triage') => {
    const { data } = await agent.api.tools.ozone.server.getConfig(
      {},
      {
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneServerGetConfig,
          role,
        ),
      },
    )
    return data
  }
})

describe('get-config', () => {
  it('returns server config', async ({ network, getConfig }) => {
    const moderatorConfig = await getConfig('moderator')
    expect(moderatorConfig.appview?.url).toBe(network.ozone.ctx.cfg.appview.url)
    expect(moderatorConfig.pds?.url).toBe(network.ozone.ctx.cfg.pds?.url)
    expect(moderatorConfig.blobDivert?.url).toBe(
      network.ozone.ctx.cfg.blobDivert?.url,
    )
    expect(moderatorConfig.chat?.url).toBe(undefined)
    expect(moderatorConfig.viewer?.role).toEqual(
      TOOLS_OZONE_TEAM.DefsRoleModerator,
    )
  })

  it('returns the right role for the viewer', async ({ getConfig }) => {
    const adminConfig = await getConfig('admin')
    expect(adminConfig.viewer?.role).toBe(TOOLS_OZONE_TEAM.DefsRoleAdmin)
  })
})
