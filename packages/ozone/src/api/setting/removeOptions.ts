import {
  AuthRequiredError,
  InvalidRequestError,
  type Server,
} from '@atproto/xrpc-server'
import type { AppContext } from '../../context.js'
import { tools } from '../../lexicons/index.js'
import {
  PriorityLevelSettingKey,
  ReportPriorityLevelSettingKey,
  isReportPrioritySetting,
} from '../../setting/constants.js'
import { getRolesForInstanceOption } from './permissions.js'

export default function (server: Server, ctx: AppContext) {
  server.add(tools.ozone.setting.removeOptions, {
    auth: ctx.authVerifier.modOrAdminToken,
    handler: async ({ input, auth }) => {
      const access = auth.credentials
      const db = ctx.db
      const { keys, scope } = input.body
      let did = ctx.cfg.service.did

      if (keys.some(isReportPrioritySetting)) {
        if (scope !== 'instance')
          throw new InvalidRequestError(
            'Report priority settings must have instance scope',
          )
        if (access.type !== 'admin_token' && !access.isAdmin) {
          throw new AuthRequiredError(
            'Only admins can manage report priorities',
          )
        }
      }

      if (scope === 'personal') {
        if (access.type !== 'moderator') {
          throw new AuthRequiredError(
            'Must use moderator auth to delete personal setting',
          )
        }

        did = access.iss
      }

      const managerRole =
        scope === 'instance' ? getRolesForInstanceOption(access) : []

      const settingService = ctx.settingService(db)
      if (
        scope === 'instance' &&
        keys.includes(PriorityLevelSettingKey) &&
        !keys.includes(ReportPriorityLevelSettingKey)
      ) {
        const { options } = await settingService.query({
          limit: 1,
          scope: 'instance',
          keys: [ReportPriorityLevelSettingKey],
        })
        if (options[0] && Object.keys(options[0].value).length) {
          throw new InvalidRequestError(
            'Remove report priority levels before removing priority levels',
          )
        }
      }

      await settingService.removeOptions(keys, {
        scope: scope === 'personal' ? 'personal' : 'instance',
        managerRole,
        did,
      })

      return {
        encoding: 'application/json',
        body: {},
      }
    },
  })
}
