import { describe, expect } from 'vitest'
import { OzoneServiceProfile, ReservedPort, TestOzone } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { com, tools } from '../../src/lexicons/index.js'
import { usersTest } from '../_fixtures.js'

type Labeler = { did: DidString; ozone: TestOzone }

const it = usersTest
  // A labeler of its own, with an account and a labeler record that the
  // AppView indexed after it started.
  .extend('labeler', { scope: 'file' }, async ({ network }, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const socket = stack.use(await ReservedPort.create())
    const profile = await OzoneServiceProfile.create(
      network.plc.url,
      socket.url,
      {
        email: 'labeler@test.com',
        handle: 'labeler.test',
        password: 'hunter2',
      },
    )
    const ozone = stack.use(
      await TestOzone.create({
        socket,
        plcUrl: network.plc.url,
        signingKey: profile.key,
        serverDid: profile.did,
        dbPostgresSchema: 'ozone_labeler',
        dbPostgresUrl: network.ozone.ctx.cfg.db.postgresUrl,
        appviewUrl: network.bsky.url,
        appviewDid: network.bsky.ctx.cfg.serverDid,
        pdsUrl: network.pds.url,
        pdsDid: network.pds.ctx.cfg.service.did,
      }),
    )
    await profile.createAccount(network.pds)
    await profile.createRecords()
    await network.processAll()
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { did: profile.did, ozone }
  })
  .extend('labeling', { scope: 'file' }, async ({ network }) => {
    // Labels `subject` through `labeler`, and waits for the AppView to have
    // processed the labels of `labeler`.
    const label = async (
      labeler: Labeler,
      subject: DidString,
      vals: { createLabelVals?: string[]; negateLabelVals?: string[] },
    ) => {
      await labeler.ozone.getModClient().emitEvent({
        subject: { $type: com.atproto.admin.defs.repoRef.$type, did: subject },
        event: {
          $type: tools.ozone.moderation.defs.modEventLabel.$type,
          createLabelVals: vals.createLabelVals ?? [],
          negateLabelVals: vals.negateLabelVals ?? [],
        },
      })
      await network.bsky.labelSub.processAll({
        [labeler.did]: await labeler.ozone.ctx.sequencer.curr(),
      })
    }

    // The values of the labels of `subject` that the AppView serves from
    // `labeler`.
    const labelVals = async (labeler: Labeler, subject: DidString) => {
      const { labels } = await network.bsky
        .getClient()
        .call(com.atproto.label.queryLabels, {
          uriPatterns: [subject],
          sources: [labeler.did],
        })
      return labels.map((label) => label.val)
    }

    return { label, labelVals }
  })

describe('label subscription', () => {
  it('stores the labels of the network Ozone, and their negations', async ({
    network,
    sc,
    labeling: { label, labelVals },
  }) => {
    const { alice } = sc.dids
    const ozone = {
      did: network.ozone.ctx.cfg.service.did,
      ozone: network.ozone,
    }

    await label(ozone, alice, { createLabelVals: ['spam'] })
    expect(await labelVals(ozone, alice)).toEqual(['spam'])
    await label(ozone, alice, { negateLabelVals: ['spam'] })
    expect(await labelVals(ozone, alice)).toEqual([])
    await label(ozone, alice, { createLabelVals: ['spam'] })
    expect(await labelVals(ozone, alice)).toEqual(['spam'])
  })

  it('stores the labels of a labeler indexed after it started', async ({
    sc,
    labeler,
    labeling: { label, labelVals },
  }) => {
    const { bob } = sc.dids

    await label(labeler, bob, { createLabelVals: ['rude'] })
    expect(await labelVals(labeler, bob)).toEqual(['rude'])
  })

  it('skips a labeler without a labeler endpoint', async ({ network, sc }) => {
    const { dan } = sc.dids
    await sc.agent.app.bsky.labeler.service.create(
      { repo: dan, rkey: 'self' },
      { policies: { labelValues: [] }, createdAt: new Date().toISOString() },
      sc.getHeaders(dan),
    )

    await network.processAll()
    await expect(
      network.bsky.labelSub.processAll({ [dan]: 0 }),
    ).rejects.toThrow(`Not subscribed to the labels of ${dan}`)
  })
})
