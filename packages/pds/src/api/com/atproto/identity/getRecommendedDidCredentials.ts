import { isDidPlc } from '@atproto/did'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.identity.getRecommendedDidCredentials, {
    auth: ctx.authVerifier.authorization({
      authorize: () => {
        // always allow
      },
    }),
    handler: async ({ auth }) => {
      const requester = auth.credentials.did
      const signingKey = await ctx.actorStore.keypair(requester)
      const kemKey = await ctx.actorStore.kemKeypair(requester)
      const verificationMethods = {
        atproto: signingKey.did(),
        ...(kemKey ? { atproto_kem: kemKey.did() } : undefined),
      }
      const account = await ctx.accountManager.getAccount(requester, {
        includeDeactivated: true,
      })
      const alsoKnownAs = account?.handle
        ? [`at://${account.handle}`]
        : undefined

      // Rotation keys only apply to did:plc
      let rotationKeys: string[] | undefined
      if (isDidPlc(requester)) {
        const plcRotationKey =
          ctx.cfg.entryway?.plcRotationKey ?? ctx.plcRotationKey.did()
        rotationKeys = [plcRotationKey]
        if (ctx.cfg.identity.recoveryDidKey) {
          rotationKeys.unshift(ctx.cfg.identity.recoveryDidKey)
        }
      }

      const services = {
        atproto_pds: {
          type: 'AtprotoPersonalDataServer',
          endpoint: ctx.cfg.service.publicUrl,
        },
      }

      return {
        encoding: 'application/json' as const,
        body: {
          alsoKnownAs,
          verificationMethods,
          rotationKeys,
          services,
        },
      }
    },
  })
}
