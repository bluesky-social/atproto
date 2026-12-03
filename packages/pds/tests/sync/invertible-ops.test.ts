import { assert, describe, expect } from 'vitest'
import type { AtUri } from '@atproto/api'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import * as repo from '@atproto/repo'
import { isValidDid } from '@atproto/syntax'
import { Subscription } from '@atproto/xrpc-server'
import { com } from '../../src/lexicons.js'
import basicSeed from '../seeds/basic.js'

// The test inverts the commits these writes put on the firehose, without
// reading the seed client: they are written before the first test.
const it = noAppViewTest.extend(
  'commits',
  { scope: 'file', auto: true },
  async ({ network }) => {
    const sc = network.getSeedClient()
    await basicSeed(sc)

    let posts: AtUri[] = []
    for (let i = 0; i < 20; i++) {
      const [aliceRef, bobRef, carolRef, danRef] = await Promise.all([
        sc.post(sc.dids.alice, 'test'),
        sc.post(sc.dids.bob, 'test'),
        sc.post(sc.dids.carol, 'test'),
        sc.post(sc.dids.dan, 'test'),
      ])
      posts = [
        ...posts,
        aliceRef.ref.uri,
        bobRef.ref.uri,
        carolRef.ref.uri,
        danRef.ref.uri,
      ]
    }
    for (const post of posts) {
      assert(isValidDid(post.hostname))
      await sc.deletePost(post.hostname, post)
    }

    await network.processAll()
  },
)

describe('invertible ops', () => {
  it('works', async ({ network }) => {
    const currSeq = (await network.pds.ctx.sequencer.curr()) ?? 0

    const sub = new Subscription({
      service: network.pds.url.replace('http://', 'ws://'),
      method: 'com.atproto.sync.subscribeRepos',
      validate: (value: unknown) => {
        return com.atproto.sync.subscribeRepos.$message.parse(value)
      },
      getParams: () => {
        return { cursor: 0 }
      },
    })

    for await (const evt of sub) {
      if (!com.atproto.sync.subscribeRepos.commit.$isTypeOf(evt)) {
        continue
      }

      const { prevData } = evt
      if (!prevData) continue

      const { blocks, root } = await repo.readCarWithRoot(evt.blocks)
      const storage = new repo.MemoryBlockstore(blocks)
      const slice = await repo.Repo.load(storage, root)

      let data = slice.data
      const ops = evt.ops
      for (const op of ops) {
        if (op.action === 'create') {
          data = await data.delete(op.path)
        } else if (op.action === 'update') {
          if (!op.prev) throw new Error('missing prev')
          data = await data.update(op.path, op.prev)
        } else if (op.action === 'delete') {
          if (!op.prev) throw new Error('missing prev')
          data = await data.add(op.path, op.prev)
        } else {
          throw new Error('unknown action')
        }
      }

      const invertedRoot = await data.getPointer()
      expect(invertedRoot.equals(prevData)).toBe(true)

      if (evt.seq >= currSeq) {
        break
      }
    }
  })
})
