import { assert, describe, expect } from 'vitest'
import { HOUR } from '@atproto/common'
import type { ModeratorClient } from '@atproto/dev-env'
import { com, tools } from '../src/lexicons/index.js'
import { adjustModerationSubjectStatus } from '../src/mod-service/status.js'
import { usersTest } from './_fixtures.js'

const it = usersTest.extend('expiry', { scope: 'file' }, ({ network }) => {
  const modClient = network.ozone.getModClient()

  async function emit(input: Parameters<ModeratorClient['emitEvent']>[0]) {
    const startedAt = Date.now()
    const emitted = await modClient.emitEvent(input)
    const finishedAt = Date.now()
    const stored = await network.ozone.ctx.db.db
      .selectFrom('moderation_event')
      .where('id', '=', emitted.id)
      .selectAll()
      .executeTakeFirstOrThrow()
    const fetched = await modClient.getEvent(emitted.id)
    expect(fetched.event).toEqual(emitted.event)
    const emittedDuration =
      'durationInHours' in emitted.event
        ? emitted.event.durationInHours
        : undefined
    return { stored, emittedDuration, startedAt, finishedAt }
  }

  return { modClient, emit }
})

function expectExpiry(
  value: string | null | undefined,
  hours: number,
  startedAt: number,
  finishedAt: number,
) {
  assert(typeof value === 'string')
  const expiry = Date.parse(value)
  expect(expiry).toBeGreaterThanOrEqual(startedAt + hours * HOUR)
  expect(expiry).toBeLessThanOrEqual(finishedAt + hours * HOUR)
}

describe('moderation event expiry', () => {
  it.for([
    { name: 'omitted', durationInHours: undefined, expectedHours: 24 },
    { name: 'zero', durationInHours: 0, expectedHours: 0 },
    { name: 'six-hour', durationInHours: 6, expectedHours: 6 },
    { name: 'negative', durationInHours: -1, expectedHours: -1 },
  ])(
    'preserves reporter-mute expiry with $name duration',
    async (
      { durationInHours, expectedHours },
      { sc, expiry: { modClient, emit } },
    ) => {
      const { stored, emittedDuration, startedAt, finishedAt } = await emit({
        subject: {
          $type: com.atproto.admin.defs.repoRef.$type,
          did: sc.dids.carol,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
          durationInHours,
        },
      })
      expect(stored.durationInHours).toBe(expectedHours)
      expect(stored.expiresAt).toBeNull()
      expect(emittedDuration).toBe(expectedHours)

      const {
        subjectStatuses: [status],
      } = await modClient.queryStatuses({
        subject: sc.dids.carol,
      })
      if (expectedHours === 0) {
        expect(status.muteReportingUntil).toBe('9999-12-31T23:59:59.999Z')
      } else {
        expectExpiry(
          status.muteReportingUntil,
          expectedHours,
          startedAt,
          finishedAt,
        )
      }
    },
  )

  it('uses 24 hours when recalculating a legacy reporter mute with null duration', async ({
    network,
    sc,
    expiry: { modClient, emit },
  }) => {
    const { stored } = await emit({
      subject: {
        $type: com.atproto.admin.defs.repoRef.$type,
        did: sc.dids.carol,
      },
      event: {
        $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
        durationInHours: 6,
      },
    })
    const startedAt = Date.now()
    await network.ozone.ctx.db.transaction(async (txn) => {
      const legacyEvent = await txn.db
        .updateTable('moderation_event')
        .set({ durationInHours: null })
        .where('id', '=', stored.id)
        .returningAll()
        .executeTakeFirstOrThrow()
      await adjustModerationSubjectStatus(txn, legacyEvent)
    })
    const finishedAt = Date.now()
    const {
      subjectStatuses: [status],
    } = await modClient.queryStatuses({
      subject: sc.dids.carol,
    })
    expectExpiry(status.muteReportingUntil, 24, startedAt, finishedAt)
  })

  it.for([
    { name: 'zero', durationInHours: 0, storedHours: 24, expectedHours: 24 },
    { name: 'six-hour', durationInHours: 6, storedHours: 6, expectedHours: 6 },
  ])(
    'preserves subject-mute expiry with $name duration',
    async (
      { durationInHours, storedHours, expectedHours },
      { sc, expiry: { modClient, emit } },
    ) => {
      const { stored, emittedDuration, startedAt, finishedAt } = await emit({
        subject: {
          $type: com.atproto.admin.defs.repoRef.$type,
          did: sc.dids.bob,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventMute.$type,
          durationInHours,
        },
      })
      expect(stored.durationInHours).toBe(storedHours)
      expect(emittedDuration).toBe(storedHours ?? undefined)
      expect(stored.expiresAt).toBe(
        new Date(
          Date.parse(stored.createdAt) + expectedHours * HOUR,
        ).toISOString(),
      )

      const {
        subjectStatuses: [status],
      } = await modClient.queryStatuses({
        subject: sc.dids.bob,
        includeMuted: true,
      })
      expectExpiry(status.muteUntil, expectedHours, startedAt, finishedAt)
    },
  )

  it('continues to require a duration for subject mutes', async ({
    sc,
    expiry: { modClient },
  }) => {
    await expect(
      modClient.emitEvent({
        subject: {
          $type: com.atproto.admin.defs.repoRef.$type,
          did: sc.dids.bob,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventMute.$type,
        },
      }),
    ).rejects.toSatisfy((err) => {
      expect(err.status).toBe(400)
      expect(err.error).toBe('InvalidRequest')
      return true
    })
  })

  it.for([
    { name: 'omitted', durationInHours: undefined, storedHours: null },
    { name: 'zero', durationInHours: 0, storedHours: null },
    { name: 'six-hour', durationInHours: 6, storedHours: 6 },
  ])(
    'preserves takedown expiry with $name duration',
    async (
      { name, durationInHours, storedHours },
      { sc, expiry: { modClient, emit } },
    ) => {
      const post = await sc.post(sc.dids.bob, `Takedown expiry ${name}`)
      const { stored, emittedDuration, startedAt, finishedAt } = await emit({
        subject: {
          $type: com.atproto.repo.strongRef.$type,
          uri: post.ref.uriStr,
          cid: post.ref.cidStr,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventTakedown.$type,
          durationInHours,
        },
      })
      expect(stored.durationInHours).toBe(storedHours)
      expect(emittedDuration).toBe(storedHours ?? undefined)
      const {
        subjectStatuses: [status],
      } = await modClient.queryStatuses({
        subject: post.ref.uriStr,
      })
      expect(status.takendown).toBe(true)
      if (storedHours === null) {
        expect(stored.expiresAt).toBeNull()
        expect(status.suspendUntil).toBeUndefined()
      } else {
        expect(stored.expiresAt).toBe(
          new Date(
            Date.parse(stored.createdAt) + storedHours * HOUR,
          ).toISOString(),
        )
        expectExpiry(status.suspendUntil, storedHours, startedAt, finishedAt)
      }
    },
  )

  it.for([
    { name: 'omitted', durationInHours: undefined, storedHours: null },
    { name: 'zero', durationInHours: 0, storedHours: null },
    { name: 'six-hour', durationInHours: 6, storedHours: 6 },
  ])(
    'preserves label expiry with $name duration',
    async (
      { name, durationInHours, storedHours },
      { network, sc, expiry: { emit } },
    ) => {
      const val = `expiry-${name}`
      const { stored, emittedDuration, startedAt, finishedAt } = await emit({
        subject: {
          $type: com.atproto.admin.defs.repoRef.$type,
          did: sc.dids.bob,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventLabel.$type,
          createLabelVals: [val],
          negateLabelVals: [],
          durationInHours,
        },
      })
      expect(stored.durationInHours).toBe(storedHours)
      expect(stored.expiresAt).toBeNull()
      expect(emittedDuration).toBe(storedHours ?? undefined)
      const label = await network.ozone.ctx.db.db
        .selectFrom('label')
        .where('uri', '=', sc.dids.bob)
        .where('val', '=', val)
        .where('neg', '=', false)
        .selectAll()
        .executeTakeFirstOrThrow()
      if (storedHours === null) {
        expect(label.exp).toBeNull()
      } else {
        expectExpiry(label.exp, storedHours, startedAt, finishedAt)
      }
    },
  )

  it.for([
    { name: 'omitted', durationInHours: undefined, storedHours: null },
    { name: 'zero', durationInHours: 0, storedHours: null },
    { name: 'six-hour', durationInHours: 6, storedHours: 6 },
  ])(
    'preserves tag expiry with $name duration',
    async (
      { name, durationInHours, storedHours },
      { network, sc, expiry: { modClient, emit } },
    ) => {
      const tag = `expiry-${name}`
      const { stored, emittedDuration, startedAt, finishedAt } = await emit({
        subject: {
          $type: com.atproto.admin.defs.repoRef.$type,
          did: sc.dids.bob,
        },
        event: {
          $type: tools.ozone.moderation.defs.modEventTag.$type,
          add: [tag],
          remove: [],
          durationInHours,
        },
      })
      expect(stored.durationInHours).toBe(storedHours)
      expect(stored.expiresAt).toBeNull()
      expect(emittedDuration).toBe(storedHours ?? undefined)
      const {
        subjectStatuses: [status],
      } = await modClient.queryStatuses({
        subject: sc.dids.bob,
        includeMuted: true,
      })
      expect(status.tags).toContain(tag)
      const expiring = await network.ozone.ctx.db.db
        .selectFrom('expiring_tag')
        .where('eventId', '=', stored.id)
        .selectAll()
        .execute()
      if (storedHours === null) {
        expect(expiring).toHaveLength(0)
      } else {
        expect(expiring).toHaveLength(1)
        expectExpiry(expiring[0].expiresAt, storedHours, startedAt, finishedAt)
      }
    },
  )
})
