import { expect, it, vi } from 'vitest'
import { encode } from '@atproto/lex-cbor'
import { cidForCbor } from '@atproto/lex-data'
import { WriteOpAction } from '@atproto/repo'
import { type NsidString, SpaceRef } from '@atproto/syntax'
import { events } from '../../events.js'
import { ACTOR_DID, SPACE_DID, createSpaceTestDb } from './_test-db.test.js'

it('counts space ops only when the enclosing transaction commits', async () => {
  await using h = await createSpaceTestDb()
  using report = vi.spyOn(events, 'repoOpsWritten')
  const ref = new SpaceRef(SPACE_DID, 'com.example.group' as NsidString, 'abc')
  const record = { $type: 'com.example.record', text: 'hello' }
  const write = {
    action: WriteOpAction.Create as const,
    uri: ref.recordUri(ACTOR_DID, 'com.example.record' as NsidString, 'one'),
    cid: await cidForCbor(encode(record)),
    record,
    blobs: [],
  }

  await expect(
    h.transact(async (space) => {
      await space.applyWrites(ref, [write])
      expect(report).not.toHaveBeenCalled()
      throw new Error('rollback')
    }),
  ).rejects.toThrow('rollback')
  expect(report).not.toHaveBeenCalled()

  await h.transact(async (space) => {
    await space.applyWrites(ref, [write])
    expect(report).not.toHaveBeenCalled()
  })
  expect(report.mock.calls).toEqual([['space', 1]])

  await h.transact((space) => space.applyWrites(ref, []))
  expect(report).toHaveBeenCalledOnce()
})
