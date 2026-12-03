import { describe, expect } from 'vitest'
import type { TestNetwork } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { lexStringify } from '@atproto/lex'
import { app } from '../src/lexicons/index.js'

type Database = TestNetwork['bsky']['db']

const it = networkTest

describe('private data', () => {
  const actorDid = 'did:plc:example'
  // This lexicon has nothing special other than being simple, convenient to use in a test.
  const namespace = app.bsky.actor.defs.profileAssociatedChat
  const key = 'self'

  const validPayload0: app.bsky.actor.defs.ProfileAssociatedChat = {
    allowIncoming: 'all',
  }
  const validPayload1: app.bsky.actor.defs.ProfileAssociatedChat = {
    allowIncoming: 'following',
  }
  const invalidPayload: app.bsky.actor.defs.ProfileAssociatedChat = {
    // @ts-expect-error we want invalid
    invalid: 'all',
  }

  it.beforeEach(({ network }) => network.processAll())
  it.afterEach(async ({ network }) => {
    // Drain pending bsync ops before clearing, so a stale op can't land after
    // the reset.
    await network.processAll()
    await clearPrivateData(network.bsky.db)
  })

  describe('create', () => {
    it('creates entry', async ({ network }) => {
      const stashClient = network.bsky.ctx.stashClient
      const db = network.bsky.db
      await stashClient.create({
        actorDid,
        namespace,
        key,
        payload: validPayload0,
      })
      await network.processAll()

      const dbResult = await db.db
        .selectFrom('private_data')
        .selectAll()
        .where('actorDid', '=', actorDid)
        .where('namespace', '=', namespace.$type)
        .where('key', '=', key)
        .executeTakeFirstOrThrow()
      expect(dbResult).toStrictEqual({
        actorDid,
        namespace: namespace.$type,
        key,
        payload: lexStringify({ ...validPayload0, $type: namespace.$type }),
        indexedAt: expect.any(String),
        updatedAt: expect.any(String),
      })
    })

    it('validates lexicon', async ({ network }) => {
      const stashClient = network.bsky.ctx.stashClient
      expect(() =>
        stashClient.create({
          actorDid,
          namespace,
          key,
          payload: invalidPayload,
        }),
      ).toThrow(
        expect.objectContaining({
          message: expect.stringContaining('allowIncoming'),
        }),
      )
    })
  })

  describe('update', () => {
    it('updates entry', async ({ network }) => {
      const stashClient = network.bsky.ctx.stashClient
      const db = network.bsky.db
      await stashClient.create({
        actorDid,
        namespace,
        key,
        payload: validPayload0,
      })
      await network.processAll()

      await stashClient.update({
        actorDid,
        namespace,
        key,
        payload: validPayload1,
      })
      await network.processAll()

      const dbResult = await db.db
        .selectFrom('private_data')
        .selectAll()
        .where('actorDid', '=', actorDid)
        .where('namespace', '=', namespace.$type)
        .where('key', '=', key)
        .executeTakeFirstOrThrow()
      expect(dbResult).toStrictEqual({
        actorDid,
        namespace: namespace.$type,
        key,
        payload: lexStringify({ ...validPayload1, $type: namespace.$type }),
        indexedAt: expect.any(String),
        updatedAt: expect.any(String),
      })
    })

    it('validates lexicon', async ({ network }) => {
      const stashClient = network.bsky.ctx.stashClient
      expect(() =>
        stashClient.update({
          actorDid,
          namespace,
          key,
          payload: invalidPayload,
        }),
      ).toThrow(
        expect.objectContaining({
          name: 'LexValidationError',
        }),
      )
    })
  })

  describe('delete', () => {
    it('deletes entry', async ({ network }) => {
      const stashClient = network.bsky.ctx.stashClient
      const db = network.bsky.db
      await stashClient.create({
        actorDid,
        namespace,
        key,
        payload: validPayload0,
      })
      await network.processAll()

      await stashClient.delete({
        actorDid,
        namespace,
        key,
      })
      await network.processAll()

      const dbResult = await db.db
        .selectFrom('private_data')
        .selectAll()
        .where('actorDid', '=', actorDid)
        .where('namespace', '=', namespace.$type)
        .where('key', '=', key)
        .executeTakeFirst()
      expect(dbResult).toBe(undefined)
    })
  })
})

const clearPrivateData = async (db: Database) => {
  await db.db.deleteFrom('private_data').execute()
}
