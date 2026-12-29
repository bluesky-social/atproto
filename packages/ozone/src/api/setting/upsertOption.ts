import {
  AuthRequiredError,
  InvalidRequestError,
  type Server,
} from '@atproto/xrpc-server'
import type { AppContext } from '../../context.js'
import type { SettingScope } from '../../db/schema/setting.js'
import { tools } from '../../lexicons/index.js'
import { isReportPrioritySetting } from '../../setting/constants.js'
import { settingValidators } from '../../setting/validators.js'
import { getManagerRole, getRolesForInstanceOption } from './permissions.js'

export default function (server: Server, ctx: AppContext) {
  server.add(tools.ozone.setting.upsertOption, {
    auth: ctx.authVerifier.modOrAdminToken,
    handler: async ({ input, auth }) => {
      const access = auth.credentials
      const db = ctx.db
      const { key, value, description, managerRole, scope } = input.body
      const serviceDid = ctx.cfg.service.did
      let ownerDid = serviceDid

      if (scope === 'personal' && access.type !== 'moderator') {
        throw new AuthRequiredError(
          'Must use moderator auth to create or update a personal setting',
        )
      }

      if (isReportPrioritySetting(key)) {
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

      // if the caller is using moderator auth and storing personal setting
      // use the caller's DID as the owner
      if (scope === 'personal' && access.type === 'moderator') {
        ownerDid = access.iss
      }

      const now = new Date()
      const settingService = ctx.settingService(db)
      const settingScope: SettingScope =
        scope === 'personal' ? 'personal' : 'instance'
      const option = {
        key,
        value,
        did: ownerDid,
        scope: settingScope,
        managerRole: scope === 'personal' ? null : getManagerRole(managerRole),
        createdBy: ownerDid,
        lastUpdatedBy: ownerDid,
        description: description || '',
        createdAt: now,
        updatedAt: now,
      }

      const manageableRoles =
        option.scope === 'instance'
          ? getRolesForInstanceOption(access)
          : undefined
      if (manageableRoles) {
        const {
          options: [existingSetting],
        } = await settingService.query({
          scope: 'instance',
          keys: [key],
          limit: 1,
          did: ownerDid,
        })

        if (
          existingSetting?.managerRole &&
          !manageableRoles.includes(existingSetting.managerRole)
        ) {
          throw new AuthRequiredError(`Not permitted to update setting ${key}`)
        }
        if (
          option.managerRole &&
          !manageableRoles.includes(option.managerRole)
        ) {
          throw new AuthRequiredError(
            `Not permitted to assign manager role for ${key}`,
          )
        }

        await settingValidators.get(key)?.(option, settingService)
      }

      const newOption = await settingService.upsert(option, manageableRoles)
      if (!newOption) {
        throw new AuthRequiredError(`Not permitted to update setting ${key}`)
      }

      return {
        encoding: 'application/json',
        body: {
          option: settingService.view(newOption),
        },
      }
    },
  })
}
