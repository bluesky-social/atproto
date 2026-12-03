import { describe, expect } from 'vitest'
import { postsTest } from '@atproto/dev-infra/fixtures'

const it = postsTest

describe('revoke account credentials event', () => {
  it('fails on non account subjects and for non admins', async ({
    network,
    sc,
  }) => {
    const modClient = network.ozone.getModClient()
    await expect(
      modClient.emitEvent({
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: sc.posts[sc.dids.alice][0].ref.uriStr,
          cid: sc.posts[sc.dids.alice][0].ref.cidStr,
        },
        event: {
          $type: 'tools.ozone.moderation.defs#revokeAccountCredentialsEvent',
          comment: 'user was hacked',
        },
      }),
    ).rejects.toThrow('Invalid subject type')
    await expect(
      modClient.emitEvent({
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.alice,
        },
        event: {
          $type: 'tools.ozone.moderation.defs#revokeAccountCredentialsEvent',
          comment: 'user was hacked',
        },
      }),
    ).rejects.toThrow('Must be an admin to revoke account credentials')
  })
})
