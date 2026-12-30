import { describe, expect } from 'vitest'
import { ModerationEventSubscription } from '@atproto/bsky'
import { ADMIN_PASSWORD, type RecordRef, TestOzone } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { com, tools } from '../../src/lexicons/index.js'
import { postsTest } from '../_fixtures.js'

const it = postsTest

describe('moderation event subscription', () => {
  it('applies takedowns of accounts, and their reversals', async ({
    network,
    sc,
  }) => {
    const { alice } = sc.dids
    const { dataplane } = network.bsky.ctx
    const modClient = network.ozone.getModClient()

    const { id } = await modClient.performTakedown({ subject: repo(alice) })
    await network.processAll()
    await expect(dataplane.getActorTakedown({ did: alice })).resolves.toEqual({
      takenDown: true,
      takedownRef: `BSKY-TAKEDOWN-${id}`,
    })

    await modClient.performReverseTakedown({ subject: repo(alice) })
    await network.processAll()
    await expect(dataplane.getActorTakedown({ did: alice })).resolves.toEqual({
      takenDown: false,
      takedownRef: '',
    })
  })

  it('applies takedowns of records and their blobs, and their reversals', async ({
    network,
    sc,
  }) => {
    const { carol } = sc.dids
    const { dataplane } = network.bsky.ctx
    const modClient = network.ozone.getModClient()
    const post = sc.posts[carol][0]
    const recordUri = post.ref.uriStr
    const cid = post.images[0].image.ref.toString()

    const { id } = await modClient.performTakedown({
      subject: record(post.ref),
      subjectBlobCids: [cid],
    })
    await network.processAll()
    await expect(dataplane.getRecordTakedown({ recordUri })).resolves.toEqual({
      takenDown: true,
      takedownRef: `BSKY-TAKEDOWN-${id}`,
    })
    await expect(
      dataplane.getBlobTakedown({ did: carol, cid }),
    ).resolves.toEqual({ takenDown: true, takedownRef: `BSKY-TAKEDOWN-${id}` })

    await modClient.performReverseTakedown({
      subject: record(post.ref),
      subjectBlobCids: [cid],
    })
    await network.processAll()
    await expect(dataplane.getRecordTakedown({ recordUri })).resolves.toEqual({
      takenDown: false,
      takedownRef: '',
    })
    await expect(
      dataplane.getBlobTakedown({ did: carol, cid }),
    ).resolves.toEqual({ takenDown: false, takedownRef: '' })
  })

  it('applies a takedown of a blob that is already taken down', async ({
    network,
    sc,
  }) => {
    const { carol } = sc.dids
    const { dataplane } = network.bsky.ctx
    const modClient = network.ozone.getModClient()
    const image = sc.posts[carol][0].images[1]
    const cid = image.image.ref.toString()
    const first = await sc.post(carol, 'first', undefined, [image])
    const second = await sc.post(carol, 'second', undefined, [image])
    await network.processAll()

    await modClient.performTakedown({
      subject: record(first.ref),
      subjectBlobCids: [cid],
    })
    const { id } = await modClient.performTakedown({
      subject: record(second.ref),
      subjectBlobCids: [cid],
    })
    await network.processAll()
    await expect(
      dataplane.getBlobTakedown({ did: carol, cid }),
    ).resolves.toEqual({ takenDown: true, takedownRef: `BSKY-TAKEDOWN-${id}` })
  })

  it('applies the events of more than one page in one poll', async ({
    network,
    sc,
  }) => {
    const { dan } = sc.dids
    const { dataplane } = network.bsky.ctx
    // @NOTE An Ozone of its own, which the network's subscription doesn't
    // poll in the background: one poll must apply all of its events.
    await using ozone = await TestOzone.create({
      plcUrl: network.plc.url,
      dbPostgresSchema: 'ozone_paging',
      dbPostgresUrl: network.ozone.ctx.cfg.db.postgresUrl,
      appviewUrl: network.bsky.url,
      appviewDid: network.bsky.ctx.cfg.serverDid,
    })
    const modClient = ozone.getModClient()
    for (let i = 0; i < 2; i++) {
      await modClient.emitEvent({
        subject: repo(dan),
        event: {
          $type: tools.ozone.moderation.defs.modEventTag.$type,
          add: [`tag-${i}`],
          remove: [],
        },
      })
    }
    const { id } = await modClient.performTakedown({ subject: repo(dan) })

    await using sub = new ModerationEventSubscription({
      ozoneUrl: ozone.url,
      ozoneAdminPassword: ADMIN_PASSWORD,
      dataplane,
      pageSize: 2,
    })
    await sub.processAll()
    await expect(dataplane.getActorTakedown({ did: dan })).resolves.toEqual({
      takenDown: true,
      takedownRef: `BSKY-TAKEDOWN-${id}`,
    })
  })
})

function repo(did: DidString) {
  return { $type: com.atproto.admin.defs.repoRef.$type, did }
}

function record(ref: RecordRef) {
  return {
    $type: com.atproto.repo.strongRef.$type,
    uri: ref.uriStr,
    cid: ref.cidStr,
  }
}
