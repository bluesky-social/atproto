import { type VerifiedRecord, readRepoStar } from '@atproto/space'
import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import { ACCESS_FULL } from '../../../../auth-scope.js'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'
import {
  PUBLISHED_COLLECTIONS,
  prepareMemberListWrites,
  preparePolicyRecordWrites,
} from '../../../../space-policy/publish.js'
import { throwInvalidArchive, toSpaceRef } from './util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.space.importRepo, {
    opts: {
      blobLimit: ctx.cfg.service.maxImportSize,
    },
    auth: ctx.authVerifier.authorization({
      checkTakedown: true,
      scopes: ACCESS_FULL,
      authorize: () => {
        // Performed in the handler as it requires the archive's space
      },
    }),
    handler: async ({ input: { body }, auth }) => {
      if (!ctx.cfg.service.acceptingImports) {
        throw new InvalidRequestError('Service is not accepting repo imports')
      }

      const { did } = auth.credentials

      // @NOTE read the whole archive before the transaction, as
      // com.atproto.repo.importRepo does with its CAR.
      const { commit, records } = await readRepo(body).catch((err) =>
        throwInvalidArchive(err, 'InvalidRepoFile'),
      )
      if (commit.repo !== did) {
        throw new InvalidRequestError(
          'Repo does not match the authenticated account',
          'RepoMismatch',
        )
      }

      // An import replaces the account's whole repo in the space, so it takes full
      // access to the space rather than grants for the collections it happens to hold.
      const ref = toSpaceRef(commit.space)
      const { permissions } = auth.credentials
      permissions?.assertSpace(ref, { action: 'read' })
      for (const action of ['create', 'update', 'delete'] as const) {
        permissions?.assertSpace(ref, { action, collection: '*' })
      }

      // Policy and member records are only written by the PDS, so the archive's are
      // left out. In the authority's own repo, they're published again from the
      // configuration importSpaceMeta set.
      const imported = records.filter(
        ({ collection }) => !PUBLISHED_COLLECTIONS.includes(collection),
      )

      const head = await ctx.actorStore.transact(did, async (actorTxn) => {
        const commit = await actorTxn.space.importRepo(ref, imported)
        if (ref.spaceDid !== did) return commit

        const policy = await actorTxn.space.getActiveSpacePolicy(ref.toString())
        const writes = [
          ...(await preparePolicyRecordWrites(actorTxn.space, ref, policy)),
          ...(await prepareMemberListWrites(actorTxn.space, ref, policy)),
        ]
        return (await actorTxn.space.applyWrites(ref, writes)) ?? commit
      })

      // Queued rather than sent. Mid-migration the account is still deactivated, and
      // until its DID document names this host, the space host can't verify a
      // notification signed here.
      await ctx.spaceNotifications.enqueue(ref, did, head)
    },
  })
}

async function readRepo(body: AsyncIterable<Uint8Array>) {
  await using repo = await readRepoStar(body)
  const records: VerifiedRecord[] = []
  for await (const record of repo.records) {
    records.push(record)
  }
  return { commit: repo.commit, records }
}
