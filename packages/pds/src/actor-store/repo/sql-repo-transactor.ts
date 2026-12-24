import { chunkArray } from '@atproto/common'
import { type Cid, parseCid } from '@atproto/lex-data'
import { BlockMap, type CommitData, type RepoStorage } from '@atproto/repo'
import type { ActorDb, RepoBlock } from '../db/index.js'
import { SqlRepoReader } from './sql-repo-reader.js'

export class SqlRepoTransactor extends SqlRepoReader implements RepoStorage {
  cache = new BlockMap<Cid>()
  now: string

  constructor(
    public db: ActorDb,
    public did: string,
    now: string = new Date().toISOString(),
  ) {
    super(db)
    this.now = now
  }

  // proactively cache all blocks from a particular commit (to prevent multiple roundtrips)
  async cacheRev(rev: string): Promise<void> {
    const res = await this.db.db
      .selectFrom('repo_block')
      .where('repoRev', '=', rev)
      .select(['repo_block.cid', 'repo_block.content'])
      .limit(15)
      .execute()
    for (const row of res) {
      this.cache.set(parseCid(row.cid), row.content)
    }
  }

  async putBlock(cid: Cid, block: Uint8Array, rev: string): Promise<void> {
    await this.db.db
      .insertInto('repo_block')
      .values({
        cid: cid.toString(),
        repoRev: rev,
        size: block.length,
        content: block,
      })
      .onConflict((oc) => oc.doNothing())
      .execute()
    this.cache.set(cid, block)
  }

  async putMany(
    toPut: Iterable<{ cid: Cid; bytes: Uint8Array }>,
    rev: string,
  ): Promise<void> {
    const blocks: RepoBlock[] = Array.from(toPut, ({ cid, bytes }) => ({
      cid: cid.toString(),
      repoRev: rev,
      size: bytes.length,
      content: bytes,
    }))

    for (const batch of chunkArray(blocks, 50)) {
      await this.db.db
        .insertInto('repo_block')
        .values(batch)
        .onConflict((oc) => oc.doNothing())
        .execute()
    }
  }

  async deleteMany(cids: Iterable<Cid>) {
    const cidStrs = Array.from(cids, (c) => c.toString())
    if (cidStrs.length < 1) return
    for (const batch of chunkArray(cidStrs, 500)) {
      await this.db.db
        .deleteFrom('repo_block')
        .where('cid', 'in', batch)
        .execute()
    }
  }

  async applyCommit(commit: CommitData, isCreate?: boolean) {
    await this.updateRoot(commit.cid, commit.rev, isCreate)
    await this.putMany(commit.newBlocks, commit.rev)
    await this.deleteMany(commit.removedCids)
  }

  async updateRoot(cid: Cid, rev: string, isCreate = false): Promise<void> {
    if (isCreate) {
      await this.db.db
        .insertInto('repo_root')
        .values({
          did: this.did,
          cid: cid.toString(),
          rev: rev,
          indexedAt: this.now,
        })
        .execute()
    } else {
      await this.db.db
        .updateTable('repo_root')
        .set({
          cid: cid.toString(),
          rev: rev,
          indexedAt: this.now,
        })
        .execute()
    }
  }

  async destroy(): Promise<void> {
    throw new Error('Destruction of SQL repo storage not allowed at runtime')
  }
}
