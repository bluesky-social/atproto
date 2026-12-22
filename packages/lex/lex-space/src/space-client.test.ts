import { assert, describe, expect, expectTypeOf, test } from 'vitest'
import { type CidString, Client, buildAgent, xrpc } from '@atproto/lex-client'
import { getBlobCidString } from '@atproto/lex-data'
import { LexValidationError, l } from '@atproto/lex-schema'
import {
  type DidString,
  SpaceRef,
  type SpaceRefString,
  isValidTid,
} from '@atproto/syntax'
import {
  type StubAccount,
  StubNetwork,
  collect,
  group,
  note,
  nsidOf,
  recordCalls,
  rkeyOf,
} from './_stub-space.test.js'
import { listSpaces } from './actions.js'
import { delegationTokenProviderFor } from './delegation-token-provider.js'
import { RepoGapError, SpaceRepoVerificationError } from './errors.js'
import { com } from './lexicons/index.js'
import { SpaceClient } from './space-client.js'
import { SpaceReader } from './space-reader.js'

const { authorizeSpaceSync, createSpace, defs, getDelegationToken } =
  com.atproto.space

const other = l.record(
  'tid',
  'com.example.otherNote',
  l.object({ text: l.string() }),
)

const bookmarks = l.space('literal:self', 'com.example.bookmarks', [])

const bodyOf = async (request: Request) => request.clone().json()

const it = test
  .extend('net', () => new StubNetwork())
  // space authority
  .extend('alice', ({ net }) => net.createAccount('alice'))
  // member, on another PDS
  .extend('bob', ({ net }) => net.createAccount('bob'))
  // not a member
  .extend('carol', ({ net }) => net.createAccount('carol'))
  // A space of alice's, where alice then bob wrote a note
  .extend('seededSpace', async ({ net, alice, bob }) => {
    const space = net.createSpace(alice)
    const open = (user: StubAccount) =>
      SpaceClient.openSpace(group, space, {
        agent: user.agent,
        didResolver: net.didResolver,
        safeFetch: net.fetch,
      })
    const { uri } = await open(alice).create(
      note.$build({ text: 'from alice' }),
    )
    await open(bob).create(note.$build({ text: 'from bob' }))
    return { space, aliceNoteRkey: rkeyOf(uri) }
  })
  .extend('space', ({ seededSpace }) => seededSpace.space)
  .extend('aliceNoteRkey', ({ seededSpace }) => seededSpace.aliceNoteRkey)
  .extend(
    'open',
    ({ net, space }) =>
      (
        user: StubAccount,
        uri: SpaceRefString = space,
        options?: Omit<SpaceClient.OpenSpaceOptions, 'agent'>,
      ) =>
        SpaceClient.openSpace(group, uri, {
          agent: user.agent,
          didResolver: net.didResolver,
          safeFetch: net.fetch,
          ...options,
        }),
  )
  // Another space of alice's, where she wrote a record holding a blob
  .extend('withBlob', async ({ net, alice, open }) => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    const blobSpace = net.createSpace(alice)
    const blob = await net.uploadBlob(alice, blobSpace, bytes, 'image/png')
    const cid = getBlobCidString(blob) as CidString
    await open(alice, blobSpace).createRecord({
      $type: note.$type,
      text: 'with a blob',
      image: blob,
    })
    return { bytes, blobSpace, cid }
  })

describe(SpaceClient, () => {
  it("lists the user's spaces from their PDS", async ({ bob, space }) => {
    const calls = recordCalls(async () =>
      Response.json({ spaces: [{ space }] }),
    )
    const client = new Client(
      buildAgent({ did: bob.did, service: bob.pds, fetch: calls.fetch }),
      // Not used by listSpaces, which only queries the user's PDS
      { service: 'did:web:appview.example#bsky_appview' },
    )

    const { spaces } = await client.call(listSpaces, { limit: 10 })
    expect(spaces.map((s) => s.space)).toEqual([space])

    const [request] = calls.requests
    const url = new URL(request.url)
    expect(url.origin).toBe(bob.pds)
    expect(nsidOf(request)).toBe(com.atproto.space.listSpaces.$lxm)
    expect(url.searchParams.get('limit')).toBe('10')
    expect(request.headers.has('atproto-proxy')).toBe(false)
  })

  describe('createSpace', () => {
    it('creates a space and opens it', async ({ net, alice }) => {
      const created = await SpaceClient.createSpace(
        alice.agent,
        group,
        {
          skey: 'created',
          policy: com.atproto.memberspace.policy.$build({}),
        },
        { didResolver: net.didResolver, safeFetch: net.fetch },
      )
      expect(created).toBeInstanceOf(SpaceClient)
      expect(created.uri).toBe(
        `at:space/${alice.did}/${group.spaceType}/created`,
      )
      expect(await bodyOf(net.to(createSpace)[0])).toEqual({
        spaceType: group.spaceType,
        skey: 'created',
        policy: com.atproto.memberspace.policy.$build({}),
      })

      await created.create(note.$build({ text: 'first' }))
      const { records } = await created.list(note.$type)
      expect(records.map((r) => r.value)).toEqual([
        note.$build({ text: 'first' }),
      ])
    })

    it('defaults the key of a literal key type', async ({ net, alice }) => {
      const created = await SpaceClient.createSpace(
        alice.agent,
        bookmarks,
        { policy: com.atproto.personalspace.policy.$build({}) },
        { safeFetch: net.fetch },
      )
      expect(created.ref.skey).toBe('self')
      expect(await bodyOf(net.to(createSpace)[0])).toMatchObject({
        skey: 'self',
      })
    })

    it('lets the PDS generate any other key', async ({ net, alice }) => {
      const created = await SpaceClient.createSpace(
        alice.agent,
        group,
        { policy: com.atproto.memberspace.policy.$build({}) },
        { safeFetch: net.fetch },
      )
      expect(isValidTid(created.ref.skey)).toBe(true)
      expect(await bodyOf(net.to(createSpace)[0])).not.toHaveProperty('skey')
    })

    it('accepts a namespace exporting the space schema as main', async ({
      net,
      alice,
    }) => {
      const created = await SpaceClient.createSpace(
        alice.agent,
        { main: group },
        {
          skey: 'namespaced',
          policy: com.atproto.memberspace.policy.$build({}),
        },
        { safeFetch: net.fetch },
      )
      expect(created.schema).toBe(group)
      expectTypeOf(created).toEqualTypeOf<SpaceClient<typeof group>>()
    })
  })

  describe('openSpace', () => {
    it('refuses a space of another type', ({ bob, space }) => {
      const forum = l.space('any', 'com.example.forum', [])
      expect(() =>
        SpaceClient.openSpace(forum, space, { agent: bob.agent }),
      ).toThrow(TypeError)
      expect(() => SpaceReader.openSpace(forum, space)).toThrow(TypeError)
    })

    it('accepts a namespace exporting the space schema as main', ({
      net,
      bob,
      space,
    }) => {
      const opened = SpaceClient.openSpace({ main: group }, space, {
        agent: bob.agent,
        safeFetch: net.fetch,
      })
      expect(opened.schema).toBe(group)
      expectTypeOf(opened).toEqualTypeOf<SpaceClient<typeof group>>()

      const reader = SpaceReader.openSpace({ main: group }, space, {
        safeFetch: net.fetch,
      })
      expect(reader.schema).toBe(group)
      expectTypeOf(reader).toEqualTypeOf<SpaceReader<typeof group>>()
    })

    it('opens a space by its authority and key', ({
      net,
      alice,
      bob,
      space,
    }) => {
      const { skey } = SpaceRef.parse(space)
      const opened = SpaceClient.openSpace(
        group,
        { authority: alice.did, skey },
        { agent: bob.agent, safeFetch: net.fetch },
      )
      expect(opened.uri).toBe(space)
    })

    it('defaults the key of a literal key type', ({ net, alice, bob }) => {
      const opened = SpaceClient.openSpace(
        bookmarks,
        { authority: alice.did },
        { agent: bob.agent, safeFetch: net.fetch },
      )
      expect(opened.uri).toBe(
        `at:space/${alice.did}/${bookmarks.spaceType}/self`,
      )
    })
  })

  describe("the user's own repo", () => {
    it('is read and written through their agent, without a space credential', async ({
      net,
      alice,
      bob,
    }) => {
      const uri = net.createSpace(alice)
      const calls = recordCalls(net.fetch)
      // No didResolver either: resolving an identity would use `fetch`
      // (did:plc) or `safeFetch` (did:web)
      const bobSpace = SpaceClient.openSpace(group, uri, {
        agent: bob.agent,
        fetch: calls.fetch,
        safeFetch: calls.fetch,
      })

      const rkey = rkeyOf(
        (await bobSpace.create(note.$build({ text: 'new' }))).uri,
      )
      await bobSpace.put(note.$build({ text: 'updated' }), { rkey })
      expect(await bobSpace.get(note.$type, { rkey })).toMatchObject({
        value: note.$build({ text: 'updated' }),
      })

      await bobSpace.applyWrites((op) => [
        op.delete(note.$type, { rkey }),
        op.create(op.getSchema(note.$type).$build({ text: 'batched' })),
      ])
      const { records } = await bobSpace.list(note.$type)
      expect(records.map((r) => r.value)).toEqual([
        note.$build({ text: 'batched' }),
      ])

      await bobSpace.clearRecords()
      expect(await collect(bobSpace.listAll(note.$type))).toEqual([])

      expect(calls.requests).toEqual([])
    })
  })

  describe('collections', () => {
    it('refuses undeclared collections', async ({ net, alice, open }) => {
      const aliceSpace = open(alice, net.createSpace(alice))
      const undeclared = new TypeError(
        `${other.$type} is not a collection of ${group.spaceType} spaces`,
      )
      const rkey = '3jzfcijpj2z2a'

      await expect(
        // @ts-expect-error not a collection of the space type
        aliceSpace.create(other.$build({ text: 'refused' })),
      ).rejects.toThrow(undeclared)
      await expect(
        // @ts-expect-error not a collection of the space type
        aliceSpace.put(other.$build({ text: 'refused' }), { rkey }),
      ).rejects.toThrow(undeclared)
      await expect(
        // @ts-expect-error not a collection of the space type
        aliceSpace.delete(other.$type, { rkey }),
      ).rejects.toThrow(undeclared)
      await expect(
        // @ts-expect-error not a collection of the space type
        aliceSpace.get(other.$type, { rkey }),
      ).rejects.toThrow(undeclared)
      await expect(
        // @ts-expect-error not a collection of the space type
        aliceSpace.list(other.$type),
      ).rejects.toThrow(undeclared)
      await expect(
        aliceSpace.applyWrites((op) => [
          // @ts-expect-error not a collection of the space type
          op.create(other.$build({ text: 'refused' })),
        ]),
      ).rejects.toThrow(undeclared)
      await expect(
        aliceSpace.applyWrites((op) => [
          // @ts-expect-error not a collection of the space type
          op.delete(other.$type, { rkey }),
        ]),
      ).rejects.toThrow(undeclared)
      await expect(
        aliceSpace.applyWrites((op) => [
          // @ts-expect-error not a collection of the space type
          op.create(op.getSchema(other.$type).$build({ text: 'refused' })),
        ]),
      ).rejects.toThrow(undeclared)
    })

    it("validates written records against the space type's schemas", async ({
      net,
      alice,
      open,
    }) => {
      const aliceSpace = open(alice, net.createSpace(alice))
      // Same collection as "note", but a different schema
      const foreign = l.record('tid', note.$type, l.object({}))
      const rkey = '3jzfcijpj2z2a'

      await expect(
        // @ts-expect-error does not match the space type's schema
        aliceSpace.create(foreign.$build({})),
      ).rejects.toThrow(LexValidationError)
      await expect(
        // @ts-expect-error does not match the space type's schema
        aliceSpace.put(foreign.$build({}), { rkey }),
      ).rejects.toThrow(LexValidationError)
      await expect(
        aliceSpace.applyWrites((op) => [
          // @ts-expect-error does not match the space type's schema
          op.update(foreign.$build({}), { rkey }),
        ]),
      ).rejects.toThrow(LexValidationError)
      expect(await aliceSpace.list(note.$type)).toMatchObject({ records: [] })
    })

    it('requires the rkey of records without a literal key', ({
      alice,
      open,
    }) => {
      const aliceSpace = open(alice)
      // Type checks only: these calls are never made
      void (() => {
        // @ts-expect-error requires an "options" argument
        void aliceSpace.get(note.$type)
        // @ts-expect-error requires an "options" argument
        void aliceSpace.put(note.$build({ text: 'missing rkey' }))
        // @ts-expect-error requires an "options" argument
        void aliceSpace.delete(note.$type)
        // "tid" keys are generated on create
        void aliceSpace.create(note.$build({ text: 'generated rkey' }))

        void aliceSpace.applyWrites((op) => [
          // @ts-expect-error requires an "options" argument
          op.update(note.$build({ text: 'missing rkey' })),
          // @ts-expect-error requires an "options" argument
          op.delete(note.$type),
          op.create(note.$build({ text: 'generated rkey' })),
        ])

        void aliceSpace.applyWrites((op) => {
          expectTypeOf(op.getSchema(note.$type)).toEqualTypeOf<typeof note>()
          // @ts-expect-error not a collection of the space type
          void op.getSchema(other.$type)
          return []
        })
      })
    })

    it('flags the records of undeclared collections', async ({
      net,
      alice,
      open,
    }) => {
      const aliceSpace = open(alice, net.createSpace(alice))
      await aliceSpace.create(note.$build({ text: 'declared' }))
      await aliceSpace.createRecord(other.$build({ text: 'undeclared' }))

      const records = await collect(aliceSpace.allRecords())
      expect(records).toHaveLength(2)
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            valid: true,
            record: note.$build({ text: 'declared' }),
          }),
          expect.objectContaining({
            valid: false,
            record: other.$build({ text: 'undeclared' }),
            error: expect.any(LexValidationError),
          }),
        ]),
      )
    })
  })

  describe('other repos', () => {
    it("reads a member's repo on another PDS", async ({
      net,
      alice,
      bob,
      space,
      aliceNoteRkey,
      open,
    }) => {
      const calls = recordCalls(net.fetch)
      const bobSpace = open(bob, space, { safeFetch: calls.fetch })
      const fromAlice = note.$build({ text: 'from alice' })

      const { records } = await bobSpace.list(note.$type, {
        repo: alice.did,
      })
      expect(records.map((r) => r.value)).toEqual([fromAlice])

      const record = await bobSpace.get(note.$type, {
        repo: alice.did,
        rkey: aliceNoteRkey,
      })
      expect(record.value).toEqual(fromAlice)

      // Sent to alice's PDS, with the credential presented to alice
      const reads = calls.requests.filter(
        (r) => nsidOf(r) !== authorizeSpaceSync.$lxm,
      )
      expect(reads).toHaveLength(2)
      for (const request of reads) {
        expect(new URL(request.url).origin).toBe(alice.pds)
        expect(request.headers.get('atproto-space-audience')).toBe(alice.did)
      }
    })

    it('lists the writer set from the space host', async ({
      net,
      alice,
      bob,
      space,
      open,
    }) => {
      const calls = recordCalls(net.fetch)
      expect(
        await collect(open(bob, space, { safeFetch: calls.fetch }).writers()),
      ).toEqual([
        expect.objectContaining({
          $type: defs.repoWrite.$type,
          repo: alice.did,
        }),
        expect.objectContaining({
          $type: defs.repoWrite.$type,
          repo: bob.did,
        }),
      ])

      const [request] = calls.to(com.atproto.space.listWriters)
      expect(new URL(request.url).origin).toBe(alice.pds)
      expect(request.headers.get('atproto-space-audience')).toBe(alice.did)
    })

    it('sends the caller headers with the MAC request', async ({
      net,
      alice,
      bob,
      space,
      aliceNoteRkey,
      open,
    }) => {
      const calls = recordCalls(net.fetch)
      await open(bob, space, { safeFetch: calls.fetch }).get(note.$type, {
        repo: alice.did,
        rkey: aliceNoteRkey,
        headers: async () => ({ 'x-caller': 'yes' }),
      })

      const [request] = calls.to(com.atproto.space.getRecord)
      expect(request.headers.get('x-caller')).toBe('yes')
      expect(request.headers.has('accept-signature')).toBe(true)
    })

    it.for([
      {
        method: com.atproto.space.getRecord,
        read: (s: SpaceClient<typeof group>, repo: DidString, rkey: string) =>
          s.get(note.$type, { repo, rkey }),
      },
      {
        method: com.atproto.space.getLatestCommit,
        read: (s: SpaceClient<typeof group>, repo: DidString) =>
          s.getLatestCommit({ repo }),
      },
      {
        method: com.atproto.space.listRepoOps,
        read: (s: SpaceClient<typeof group>, repo: DidString) =>
          s.listRepoOps({ repo }),
      },
      {
        method: com.atproto.space.getRepo,
        read: (s: SpaceClient<typeof group>, repo: DidString) =>
          s.getRepoSnapshot({ repo }),
      },
    ])(
      'rejects a $method.$lxm response without a MAC, after one retry',
      async (
        { method, read },
        { net, alice, bob, space, aliceNoteRkey, open },
      ) => {
        const calls = recordCalls(async (request) => {
          const response = await net.fetch(request)
          const headers = new Headers(response.headers)
          headers.delete('signature')
          return new Response(response.body, {
            status: response.status,
            headers,
          })
        })

        await expect(
          read(
            open(bob, space, { safeFetch: calls.fetch }),
            alice.did,
            aliceNoteRkey,
          ),
        ).rejects.toBeInstanceOf(SpaceRepoVerificationError)
        // Retried in case the author's KEM key was rotated
        expect(calls.to(method)).toHaveLength(2)
      },
    )
  })

  describe('space-wide reads', () => {
    it("iterates over a repo's records across pages", async ({
      net,
      alice,
      bob,
      open,
    }) => {
      const uri = net.createSpace(alice)
      await open(bob, uri).create(note.$build({ text: 'one' }))
      await open(bob, uri).create(note.$build({ text: 'two' }))
      const calls = recordCalls(net.fetch)

      const records = await collect(
        open(alice, uri, { safeFetch: calls.fetch }).listAll(note.$type, {
          repo: bob.did,
          limit: 1,
        }),
      )
      expect(records.map((r) => r.value)).toEqual(
        expect.arrayContaining([
          note.$build({ text: 'one' }),
          note.$build({ text: 'two' }),
        ]),
      )
      expect(records).toHaveLength(2)
      expect(
        calls
          .to(com.atproto.space.listRecords)
          .map((r) => new URL(r.url).searchParams.get('limit')),
      ).toEqual(['1', '1'])
    })

    it('iterates over the records of every writer', async ({
      alice,
      bob,
      open,
    }) => {
      const records = await collect(open(alice).allRecords())
      type Valid = Extract<(typeof records)[number], { valid: true }>
      expectTypeOf<Valid['collection']>().toEqualTypeOf<typeof note.$type>()
      expect(records).toEqual([
        expect.objectContaining({
          repo: alice.did,
          valid: true,
          record: note.$build({ text: 'from alice' }),
        }),
        expect.objectContaining({
          repo: bob.did,
          valid: true,
          record: note.$build({ text: 'from bob' }),
        }),
      ])
    })

    it('skips repos removed from the writer set', async ({
      net,
      alice,
      bob,
      open,
    }) => {
      const uri = net.createSpace(alice)
      await open(alice, uri).create(note.$build({ text: 'from alice' }))
      await open(bob, uri).create(note.$build({ text: 'from bob' }))
      await xrpc(alice.agent, com.atproto.space.removeWriter, {
        body: { space: uri, repo: bob.did },
      })
      const calls = recordCalls(net.fetch)

      const records = await collect(
        open(alice, uri, { safeFetch: calls.fetch }).allRecords(),
      )
      expect(records.map((r) => r.repo)).toEqual([alice.did])
      expect(calls.to(com.atproto.space.getRepo)).toEqual([])
    })
  })

  describe('repo sync', () => {
    it('verifies the latest commit of a repo', async ({
      alice,
      bob,
      space,
      open,
    }) => {
      const { body } = await open(alice).getLatestCommit({
        repo: bob.did,
      })
      expect(body.commit).toMatchObject({ repo: bob.did, space })
    })

    it('pulls a repo in full, then incrementally', async ({
      net,
      alice,
      bob,
      open,
    }) => {
      const uri = net.createSpace(alice)
      const bobSpace = open(bob, uri)
      await bobSpace.create(note.$build({ text: 'kept' }))
      const updated = rkeyOf(
        (await bobSpace.create(note.$build({ text: 'before' }))).uri,
      )
      const aliceSpace = open(alice, uri)

      const snapshot = await aliceSpace.pullRepo({ repo: bob.did })
      assert(snapshot.type === 'snapshot')
      const index = new Map(
        snapshot.records.map((r) => [`${r.collection}/${r.rkey}`, r.cid]),
      )
      expect(index.size).toBe(2)

      await bobSpace.put(note.$build({ text: 'after' }), { rkey: updated })
      const created = rkeyOf(
        (await bobSpace.create(note.$build({ text: 'created' }))).uri,
      )
      const transient = await bobSpace.create(
        note.$build({ text: 'transient' }),
      )
      await bobSpace.delete(note.$type, { rkey: rkeyOf(transient.uri) })

      const pulled = await aliceSpace.pullRepo({
        repo: bob.did,
        head: snapshot.head,
        lookup: (collection, rkey) => index.get(`${collection}/${rkey}`),
      })
      assert(pulled.type === 'changes')
      // The transient record, created then deleted, did not change
      expect(
        pulled.changes.map((c) => ({
          rkey: c.rkey,
          prev: c.prev?.toString() ?? null,
          record: c.record,
        })),
      ).toEqual(
        expect.arrayContaining([
          {
            rkey: updated,
            prev: index.get(`${note.$type}/${updated}`)?.toString(),
            record: note.$build({ text: 'after' }),
          },
          {
            rkey: created,
            prev: null,
            record: note.$build({ text: 'created' }),
          },
        ]),
      )
      expect(pulled.changes).toHaveLength(2)

      const full = await aliceSpace.getRepoSnapshot({ repo: bob.did })
      expect(pulled.head).toEqual(full.head)
    })

    it('pulls a repo its host does not have as empty', async ({
      alice,
      bob,
      carol,
      open,
    }) => {
      const aliceSpace = open(alice)
      // Carol never wrote to the space
      expect(await aliceSpace.pullRepo({ repo: carol.did })).toEqual({
        type: 'empty',
      })

      // Nor with a known state, e.g. of a repo since garbage collected
      const { head } = await aliceSpace.getRepoSnapshot({ repo: bob.did })
      expect(
        await aliceSpace.pullRepo({
          repo: carol.did,
          head,
          lookup: () => undefined,
        }),
      ).toEqual({ type: 'empty' })
    })

    it('falls back to a full pull when the known state diverged', async ({
      net,
      alice,
      bob,
      open,
    }) => {
      const uri = net.createSpace(alice)
      const bobSpace = open(bob, uri)
      const { uri: recordUri } = await bobSpace.create(
        note.$build({ text: 'before' }),
      )
      const aliceSpace = open(alice, uri)

      const { head } = await aliceSpace.getRepoSnapshot({ repo: bob.did })
      await bobSpace.put(note.$build({ text: 'after' }), {
        rkey: rkeyOf(recordUri),
      })

      // A lookup missing the updated record diverges from the operation log
      const lookup = () => undefined
      await expect(
        aliceSpace.syncRepo({ repo: bob.did, head, lookup }),
      ).rejects.toBeInstanceOf(RepoGapError)

      const pulled = await aliceSpace.pullRepo({
        repo: bob.did,
        head,
        lookup,
      })
      assert(pulled.type === 'snapshot')
      expect(pulled.records.map((r) => r.record)).toEqual([
        note.$build({ text: 'after' }),
      ])
    })
  })

  describe('blobs', () => {
    it('gets blobs verified against their CID', async ({
      alice,
      bob,
      open,
      withBlob: { bytes, blobSpace, cid },
    }) => {
      const bobSpace = open(bob, blobSpace)

      const { body } = await bobSpace.getBlob({ repo: alice.did, cid })
      expect(body).toEqual(bytes)

      const listed = await bobSpace.listBlobs({ repo: alice.did })
      expect(listed.body.cids).toEqual([cid])
    })

    it('rejects a blob that does not match its CID', async ({
      net,
      alice,
      bob,
      open,
      withBlob: { blobSpace, cid },
    }) => {
      const calls = recordCalls(async (request) => {
        const response = await net.fetch(request)
        if (nsidOf(request) !== com.atproto.space.getBlob.$lxm) return response
        return new Response(new Uint8Array([6, 6, 6]), {
          status: response.status,
          headers: response.headers,
        })
      })

      await expect(
        open(bob, blobSpace, { safeFetch: calls.fetch }).getBlob({
          repo: alice.did,
          cid,
        }),
      ).rejects.toBeInstanceOf(SpaceRepoVerificationError)
    })
  })

  describe('credentials', () => {
    it('mints one credential for concurrent requests, and reuses it', async ({
      net,
      alice,
      bob,
      space,
      open,
    }) => {
      const calls = recordCalls(net.fetch)
      const bobSpace = open(bob, space, { safeFetch: calls.fetch })

      await Promise.all([
        bobSpace.list(note.$type, { repo: alice.did }),
        bobSpace.listWriters(),
      ])
      await bobSpace.list(note.$type, { repo: alice.did })

      expect(calls.to(authorizeSpaceSync)).toHaveLength(1)
    })

    it('authorizes early, and renews on demand', async ({
      net,
      bob,
      space,
      open,
    }) => {
      const calls = recordCalls(net.fetch)
      const bobSpace = open(bob, space, { safeFetch: calls.fetch })

      const credential = await bobSpace.authorize()
      expect(credential.spaceRev).toEqual(expect.any(String))
      expect(await bobSpace.authorize()).toBe(credential)

      const renewed = await bobSpace.authorize({ renew: true })
      expect(renewed.token).not.toBe(credential.token)
      expect(calls.to(authorizeSpaceSync)).toHaveLength(2)
    })

    it('retries a refused mint instead of caching it', async ({
      net,
      carol,
      space,
      open,
    }) => {
      const calls = recordCalls(async (request) =>
        nsidOf(request) === authorizeSpaceSync.$lxm
          ? Response.json(
              { error: 'SpaceNotFound', message: 'Space not found' },
              { status: 400 },
            )
          : net.fetch(request),
      )
      const carolSpace = open(carol, space, { safeFetch: calls.fetch })

      await expect(carolSpace.authorize()).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      await expect(carolSpace.listWriters()).rejects.toMatchObject({
        error: 'SpaceNotFound',
      })
      expect(calls.to(authorizeSpaceSync)).toHaveLength(2)
    })
  })

  describe('SpaceReader', () => {
    it('reads with a delegation token provider', async ({
      net,
      alice,
      bob,
      space,
    }) => {
      const calls = recordCalls(net.fetch)
      const reader = SpaceReader.openSpace(group, space, {
        didResolver: net.didResolver,
        safeFetch: calls.fetch,
        delegationTokenProvider: delegationTokenProviderFor(bob.agent),
      })

      const { body } = await reader.listRecords({ repo: alice.did })
      expect(body.records.map((r) => r.value)).toEqual([
        note.$build({ text: 'from alice' }),
      ])

      // Issued by bob's PDS, and exchanged with the space host
      const [issued] = net.to(getDelegationToken)
      expect(new URL(issued.url).origin).toBe(bob.pds)
      const {
        body: { token },
      } = await xrpc(bob.agent, getDelegationToken, { params: { space } })
      expect(await bodyOf(calls.to(authorizeSpaceSync)[0])).toMatchObject({
        space,
        delegationToken: token,
      })
    })

    it('reads a public space without a delegation token', async ({
      net,
      alice,
      open,
    }) => {
      const publicSpace = net.createSpace(alice, {
        policy: com.atproto.memberspace.policy.$build({ publicRead: true }),
      })
      await open(alice, publicSpace).create(note.$build({ text: 'for anyone' }))
      const calls = recordCalls(net.fetch)

      const reader = SpaceReader.openSpace(group, publicSpace, {
        didResolver: net.didResolver,
        safeFetch: calls.fetch,
      })

      const { records } = await reader.getRepoSnapshot({
        repo: alice.did,
      })
      expect(records.map((r) => r.record)).toEqual([
        note.$build({ text: 'for anyone' }),
      ])
      const [authorization] = calls.to(authorizeSpaceSync)
      expect(await bodyOf(authorization)).not.toHaveProperty('delegationToken')
    })
  })
})
