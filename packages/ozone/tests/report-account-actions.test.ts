import { beforeAll, describe, expect, it } from 'vitest'
import type { ModeratorClient } from '@atproto/dev-env'
import { chat, com, tools } from '../src/lexicons/index.js'
import { label, setupAccountActions, takedown } from './_account-actions.js'

describe('report linkage between accounts and content', () => {
  const t = setupAccountActions('ozone_report_account_actions')
  const { fixture, reports, detail, activities, snapshots } = t
  let mod: ModeratorClient

  beforeAll(() => {
    mod = t.mod
  })

  describe.each(['account', 'record', 'message', 'conversation'] as const)(
    'default %s targeting',
    (kind) => {
      it.each([
        { subjects: undefined },
        { subjects: [] },
        { subjectTypes: [] },
      ])(
        'keeps the current subject when additional subjects are %j',
        async (targeting) => {
          const f = await fixture()
          const subject = kind === 'record' ? f.records[0] : f[kind]
          const [current, ...untouched] = await reports([
            subject,
            f.records[1],
            ...(kind !== 'account' ? [f.account] : []),
            ...(kind !== 'record' ? [f.records[0]] : []),
            ...(kind !== 'message' ? [f.message] : []),
            ...(kind !== 'conversation' ? [f.conversation] : []),
            ...(kind === 'message'
              ? [
                  chat.bsky.convo.defs.messageRef.$build({
                    ...f.message,
                    convoId: 'other-conversation',
                  }),
                ]
              : []),
          ])
          const before = await snapshots(untouched)
          await mod.emitEvent({
            subject,
            event: tools.ozone.moderation.defs.modEventAcknowledge.$build({}),
            reportAction: { all: true, ...targeting },
          })
          expect((await detail(current.id)).status).toBe('closed')
          expect(await snapshots(untouched)).toEqual(before)
        },
      )
    },
  )

  it.each(['label', 'takedown'] as const)(
    'closes matching types on the account and one exact record with an account %s',
    async (kind) => {
      const f = await fixture()
      const other = await fixture()
      const rude = com.atproto.moderation.defs.ReasonRude
      const created = await reports([
        f.account,
        f.records[0],
        f.records[0],
        { subject: f.records[0], reasonType: rude },
        { subject: f.account, reasonType: rude },
        { subject: f.records[0], reasonType: rude },
        f.records[1],
        f.message,
        f.conversation,
        other.account,
        other.records[0],
      ])
      const selected = created.slice(0, 4)
      const explicit = selected[3]
      const untouched = created.slice(4)
      const before = await snapshots(untouched)
      const event = await mod.emitEvent({
        subject: f.account,
        event: kind === 'label' ? label() : takedown(),
        reportAction: {
          subjects: [f.records[0]],
          types: [com.atproto.moderation.defs.ReasonSpam],
          ids: [explicit.id],
          note: 'Reviewed account and content reports',
        },
      })
      for (const r of selected) {
        expect(await detail(r.id)).toMatchObject({
          status: 'closed',
          actionEventIds: [event.id],
          actionNote: 'Reviewed account and content reports',
        })
        expect(await activities(r.id)).toContainEqual(
          expect.objectContaining({
            activity: expect.objectContaining({
              $type: tools.ozone.report.defs.closeActivity.$type,
            }),
            meta: expect.objectContaining({
              resolution: 'linked',
              actionEventId: event.id,
            }),
          }),
        )
      }
      expect(await snapshots(untouched)).toEqual(before)
    },
  )

  it.each(['message', 'conversation'] as const)(
    'closes the account and exact %s reports without widening or duplicate activities',
    async (kind) => {
      const f = await fixture()
      const other = await fixture()
      const created = await reports([
        f.account,
        f[kind],
        f.records[0],
        kind === 'message' ? f.conversation : f.message,
        chat.bsky.convo.defs.messageRef.$build({
          ...f.message,
          convoId: 'other-conversation',
        }),
        chat.bsky.convo.defs.convoRef.$build({
          ...f.conversation,
          convoId: 'other-conversation',
        }),
        other[kind],
        other.account,
      ])
      const selected = created.slice(0, 2)
      const untouched = created.slice(2)
      const before = await snapshots(untouched)
      const event = await mod.emitEvent({
        subject: f.account,
        event: tools.ozone.moderation.defs.modEventAcknowledge.$build({}),
        reportAction: { subjects: [f[kind], f[kind], f.account], all: true },
      })
      for (const r of selected) {
        expect(await detail(r.id)).toMatchObject({
          status: 'closed',
          actionEventIds: [event.id],
        })
        const closed = (await activities(r.id)).filter(
          ({ activity }) =>
            activity.$type === tools.ozone.report.defs.closeActivity.$type,
        )
        expect(closed).toHaveLength(1)
      }
      expect(await snapshots(untouched)).toEqual(before)
    },
  )

  it('combines exact records and messages while always retaining the account subject', async () => {
    const f = await fixture()
    const created = await reports([
      f.account,
      f.records[0],
      f.message,
      f.records[1],
      f.conversation,
    ])
    const selected = created.slice(0, 3)
    const untouched = created.slice(3)
    const before = await snapshots(untouched)
    const event = await mod.emitEvent({
      subject: f.account,
      event: label(),
      reportAction: { subjects: [f.records[0], f.message], all: true },
    })
    for (const r of selected) {
      expect(await detail(r.id)).toMatchObject({
        status: 'closed',
        actionEventIds: [event.id],
      })
    }
    expect(await snapshots(untouched)).toEqual(before)
  })
})
