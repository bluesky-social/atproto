import { P256Keypair } from '@atproto/crypto'
import type { DidDocument } from '@atproto/did'
import { cidForLex } from '@atproto/lex-cbor'
import {
  type AccountAgent,
  type DidString,
  type NsidString,
  buildAgent,
} from '@atproto/lex-client'
import {
  type Cid,
  type LexMap,
  type TypedBlobRef,
  cidForRawBytes,
  ui8ConcatAsync,
} from '@atproto/lex-data'
import { type $Typed, l } from '@atproto/lex-schema'
import {
  LexRouter,
  LexServerAuthError,
  LexServerError,
} from '@atproto/lex-server'
import {
  COMMIT_MAC_PROFILE,
  type CreateMacParams,
  type MacProfile,
  RECORD_MAC_PROFILE,
  RepoCommit,
  createCommitMacHeaders,
  createRecordMacHeaders,
  createSpaceCredential,
  decapsulate,
  parseMacRequest,
  parseSpaceToken,
  serializeRecord,
  verifyCredentialSig,
  writeRepoStar,
} from '@atproto/space'
import {
  type RecordKeyString,
  SpaceRef,
  type SpaceRefString,
  type TidString,
} from '@atproto/syntax'
import type { AtprotoDidResolver } from '@atproto-labs/did-resolver'
import type { Member } from './lexicons/com/atproto/memberspace/defs.js'
import type {
  RepoRemoved,
  RepoWrite,
} from './lexicons/com/atproto/space/defs.js'
import { com } from './lexicons/index.js'
import type { SpacePolicy } from './policies/space-policy-manager.js'

const { space: lexSpace, memberspace } = com.atproto
const { repoWrite, repoRemoved } = lexSpace.defs

export const note = l.record(
  'tid',
  'com.example.spaceNote',
  l.object({ text: l.string() }),
)

export const group = l.space('any', 'com.example.group', [note])

/**
 * A `fetch` recording the requests made through it, which `respond` serves.
 */
export function recordCalls(respond: (request: Request) => Promise<Response>) {
  const requests: Request[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    requests.push(request.clone())
    return respond(request)
  }
  const to = (method: { $lxm: string }) =>
    requests.filter((request) => nsidOf(request) === method.$lxm)
  return { fetch, requests, to }
}

export function nsidOf(request: Request): string {
  return new URL(request.url).pathname.replace(/^\/xrpc\//, '')
}

export function rkeyOf(uri: string): string {
  return uri.split('/').pop()!
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = []
  for await (const item of iterable) items.push(item)
  return items
}

const S32 = '234567abcdefghijklmnopqrstuvwxyz'
let lastTid = 0n

/** A TID greater than any before it, as a PDS generates revisions and keys. */
export function nextTid(): TidString {
  const now = (BigInt(Date.now()) * 1000n) << 10n
  lastTid = now > lastTid ? now : lastTid + 1024n
  let tid = ''
  for (let n = lastTid, i = 0; i < 13; i++, n >>= 5n) {
    tid = S32[Number(n & 31n)] + tid
  }
  return tid as TidString
}

/** An account: its DID document names its PDS and its `#atproto_kem` key. */
export type StubAccount = {
  did: DidString
  /** The origin of its PDS. */
  pds: string
  /** Its `#atproto_kem` key, with which its PDS MACs its repos. */
  kemKey: P256Keypair
  /** Its session, on its PDS. */
  agent: AccountAgent
}

type StoredRecord = {
  collection: NsidString
  rkey: RecordKeyString
  cid: Cid
  value: LexMap
}

type RepoOp = Omit<StoredRecord, 'cid' | 'value'> & {
  rev: TidString
  cid: Cid | null
  prev: Cid | null
}

/** A record write; one without a value deletes the record. */
type Write = { collection: NsidString; rkey: string; value?: LexMap }

/** An account's repo in a space, with its operation log. */
class StubRepo {
  readonly records = new Map<string, StoredRecord>()
  readonly ops: RepoOp[] = []
  readonly blobs = new Map<string, Uint8Array>()
  rev?: TidString

  constructor(
    readonly space: SpaceRefString,
    readonly did: DidString,
  ) {}

  /** Applies `writes` at a new revision. */
  async apply(writes: Write[]): Promise<StoredRecord[]> {
    const rev = nextTid()
    const written: StoredRecord[] = []
    for (const { collection, value, ...write } of writes) {
      const rkey = write.rkey as RecordKeyString
      const path = `${collection}/${rkey}`
      const prev = this.records.get(path)?.cid ?? null
      if (value) {
        const record = { collection, rkey, cid: await cidForLex(value), value }
        this.records.set(path, record)
        this.ops.push({ rev, collection, rkey, cid: record.cid, prev })
        written.push(record)
      } else if (prev) {
        this.records.delete(path)
        this.ops.push({ rev, collection, rkey, cid: null, prev })
      }
    }
    this.rev = rev
    return written
  }

  /** Deletes every record, starting a new operation log. */
  clear() {
    this.records.clear()
    this.ops.length = 0
    this.rev = nextTid()
  }

  /** The records, in path order. */
  sorted(): StoredRecord[] {
    return [...this.records.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, record]) => record)
  }

  commit() {
    return RepoCommit.fromRecords(this.records.values()).toCommit({
      space: this.space,
      repo: this.did,
      rev: this.rev!,
    })
  }

  uri({ collection, rkey }: { collection: NsidString; rkey: string }) {
    return `${this.space}/${this.did}/${collection}/${rkey}` as const
  }
}

type StubSpace = {
  authority: StubAccount
  policy: SpacePolicy
  members: Map<DidString, Member>
  /** Each repo's latest update, in `spaceRev` order. */
  writers: Map<DidString, $Typed<RepoWrite> | $Typed<RepoRemoved>>
}

/**
 * Stands in for the PDSes of a few accounts, and for the DID directory. Each
 * PDS keeps its accounts' repos in memory, and serves them as a PDS does: to
 * the account's own session, or to a space credential presented to the
 * account, with the MACs that readers verify. The space authority's PDS
 * governs the space: it mints credentials (for anyone) and lists the writer
 * set.
 *
 * Requests are answered in-process by an `@atproto/lex-server` router, which
 * checks them against the lexicons, and recorded.
 */
export class StubNetwork {
  readonly #accounts = new Map<DidString, StubAccount>()
  readonly #spaces = new Map<SpaceRefString, StubSpace>()
  readonly #repos = new Map<string, StubRepo>()
  readonly #router = new LexRouter()
  // Signs the credentials minted by every space authority.
  readonly #credentialKey = P256Keypair.create()

  readonly #calls = recordCalls(async (request) => {
    const { origin } = new URL(request.url)
    if (![...this.#accounts.values()].some((a) => a.pds === origin)) {
      throw new TypeError(`fetch failed: unknown host ${origin}`)
    }
    return this.#router.fetch(request)
  })

  /** Reaches the accounts' PDSes. */
  readonly fetch = this.#calls.fetch
  /** Every request made through {@link fetch}, in order. */
  readonly requests = this.#calls.requests
  readonly to = this.#calls.to

  /** Resolves the accounts' DID documents. */
  readonly didResolver = {
    resolve: async (did: string): Promise<DidDocument> => {
      const account = this.#accounts.get(did as DidString)
      if (!account) throw new Error(`Unknown DID: ${did}`)
      return {
        id: account.did,
        verificationMethod: [
          {
            id: `${account.did}#atproto_kem`,
            type: 'Multikey',
            controller: account.did,
            publicKeyMultibase: account.kemKey.did().slice('did:key:'.length),
          },
        ],
        service: [
          {
            id: '#atproto_pds',
            type: 'AtprotoPersonalDataServer',
            serviceEndpoint: account.pds,
          },
        ],
      }
    },
  } as unknown as AtprotoDidResolver

  constructor() {
    this.#addAccountMethods()
    this.#addRepoMethods()
    this.#addSpaceMethods()
  }

  async createAccount(name: string): Promise<StubAccount> {
    const did: DidString = `did:plc:${name}`
    const pds = `https://${name}.pds.example`
    const account = {
      did,
      pds,
      kemKey: await P256Keypair.create(),
      agent: buildAgent({
        did,
        service: pds,
        fetch: this.fetch,
        headers: { authorization: `Bearer ${did}` },
      }),
    }
    this.#accounts.set(did, account)
    return account
  }

  /** Creates a space, as `createSpace` would, without a request. */
  createSpace(
    authority: StubAccount,
    {
      spaceType = group.spaceType,
      skey = nextTid(),
      policy,
    }: {
      spaceType?: NsidString
      skey?: string
      policy?: SpacePolicy
    } = {},
  ): SpaceRefString {
    const ref = new SpaceRef(authority.did, spaceType, skey as RecordKeyString)
    const uri = ref.toString()
    if (this.#spaces.has(uri)) {
      throw new LexServerError(400, {
        error: 'SpaceAlreadyExists',
        message: `Space already exists: ${uri}`,
      })
    }
    this.#spaces.set(uri, {
      authority,
      policy: policy ?? memberspace.policy.$build({}),
      members: new Map(),
      writers: new Map(),
    })
    return uri
  }

  /** Stores a blob in an account's repo in a space, as if uploaded. */
  async uploadBlob(
    account: StubAccount,
    space: SpaceRefString,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<TypedBlobRef> {
    const ref = await cidForRawBytes(bytes)
    this.#repo(space, account.did).blobs.set(ref.toString(), bytes)
    return { $type: 'blob', ref, mimeType, size: bytes.length }
  }

  #repo(space: SpaceRefString, did: DidString): StubRepo {
    const key = `${space} ${did}`
    let repo = this.#repos.get(key)
    if (!repo) this.#repos.set(key, (repo = new StubRepo(space, did)))
    return repo
  }

  /** Updates the writer set of the repo's space, if this network governs it. */
  #sequence(repo: StubRepo) {
    const space = this.#spaces.get(repo.space)
    if (!space) return
    space.writers.delete(repo.did)
    space.writers.set(
      repo.did,
      repoWrite.$build({
        repo: repo.did,
        repoRev: repo.rev!,
        data: repo.commit().data,
        spaceRev: nextTid(),
      }),
    )
  }

  /** The account of the session the request was made with, at its PDS. */
  #session(request: Request): StubAccount {
    const did = request.headers.get('authorization')?.match(/^Bearer (.+)$/)
    const account = did && this.#accounts.get(did[1] as DidString)
    if (!account || new URL(request.url).origin !== account.pds) {
      throw new LexServerAuthError('AuthenticationRequired', 'Invalid session')
    }
    return account
  }

  /** The account whose repo is requested, which must be hosted here. */
  #host(request: Request, did: DidString): StubAccount {
    const account = this.#accounts.get(did)
    if (!account || new URL(request.url).origin !== account.pds) {
      throw new LexServerError(400, {
        error: 'RepoNotFound',
        message: `Could not find repo for DID: ${did}`,
      })
    }
    return account
  }

  /** Checks the request presents a credential for `space` to `audience`. */
  async #checkCredential(
    request: Request,
    space: SpaceRefString,
    audience: DidString,
  ) {
    const auth = request.headers.get('authorization')
    const token = auth?.match(/^Atproto-Space-Credential (.+)$/)?.[1]
    try {
      if (!token) throw new Error('Missing space credential')
      const { payload } = parseSpaceToken('credential', token)
      if (payload.sub !== space) throw new Error('Credential for another space')
      if (request.headers.get('atproto-space-audience') !== audience) {
        throw new Error('Credential presented to another audience')
      }
      await verifyCredentialSig(
        Object.fromEntries(request.headers),
        payload.cnf!.kid,
      )
    } catch (cause) {
      throw new LexServerAuthError(
        'AuthenticationRequired',
        (cause as Error).message,
        {},
        { cause },
      )
    }
  }

  /**
   * The repo a read targets, if any: read by its account's session, or with
   * a space credential presented to its account.
   */
  async #readable(
    request: Request,
    { space, repo }: { space: SpaceRefString; repo: DidString },
  ) {
    const account = this.#host(request, repo)
    if (request.headers.get('authorization') !== `Bearer ${repo}`) {
      await this.#checkCredential(request, space, repo)
    }
    return { account, stored: this.#repos.get(`${space} ${repo}`) }
  }

  /** A repo with a commit: one that was written to. */
  #committed(stored: StubRepo | undefined, did: DidString): StubRepo {
    if (!stored?.rev) {
      throw new LexServerError(400, {
        error: 'RepoNotFound',
        message: `Could not find repo for DID: ${did}`,
      })
    }
    return stored
  }

  /** The MAC parameters requested for `profile`, if any. */
  #macParams(
    request: Request,
    account: StubAccount,
    profile: MacProfile,
  ): CreateMacParams | undefined {
    const header = request.headers.get('accept-signature') ?? undefined
    const mac = parseMacRequest(header, profile)
    return (
      mac && { ...mac, sharedSecret: decapsulate(account.kemKey, mac.keyShare) }
    )
  }

  #commitMac(request: Request, account: StubAccount, stored: StubRepo) {
    const commit = stored.commit()
    const mac = this.#macParams(request, account, COMMIT_MAC_PROFILE)
    return {
      commit,
      headers: mac && createCommitMacHeaders(commit, mac).headers,
    }
  }

  /** A space governed here, managed by its authority's session. */
  #managed(request: Request, uri: SpaceRefString): StubSpace {
    const session = this.#session(request)
    const space = this.#spaces.get(uri)
    if (!space || space.authority !== session) {
      throw new LexServerError(400, {
        error: 'SpaceNotFound',
        message: `Space not found: ${uri}`,
      })
    }
    return space
  }

  #members(request: Request, uri: SpaceRefString) {
    const space = this.#managed(request, uri)
    if (!memberspace.policy.$matches(space.policy)) {
      throw new LexServerError(400, {
        error: 'PolicyMismatch',
        message: `Not a memberspace: ${uri}`,
      })
    }
    return space.members
  }

  // The methods an account calls on its own PDS, for its own repos.
  #addAccountMethods() {
    const write = async (
      request: Request,
      { space, repo }: { space: SpaceRefString; repo: DidString },
      writes: Write[],
    ) => {
      if (this.#session(request).did !== repo) {
        throw new LexServerAuthError('AuthenticationRequired', 'Not your repo')
      }
      const stored = this.#repo(space, repo)
      const written = await stored.apply(writes)
      this.#sequence(stored)
      return written.map((r) => ({ uri: stored.uri(r), cid: r.cid.toString() }))
    }

    this.#router
      .add(lexSpace.createSpace, ({ input: { body }, request }) => ({
        body: { space: this.createSpace(this.#session(request), body) },
      }))
      .add(lexSpace.getDelegationToken, ({ params, request }) => ({
        body: {
          token: `delegated by ${this.#session(request).did} for ${params.space}`,
        },
      }))
      .add(lexSpace.createRecord, async ({ input: { body }, request }) => {
        const { collection, rkey = nextTid(), record } = body
        const [written] = await write(request, body, [
          { collection, rkey, value: record as LexMap },
        ])
        return { body: written }
      })
      .add(lexSpace.putRecord, async ({ input: { body }, request }) => {
        const { collection, rkey, record } = body
        const [written] = await write(request, body, [
          { collection, rkey, value: record as LexMap },
        ])
        return { body: written }
      })
      .add(lexSpace.deleteRecord, async ({ input: { body }, request }) => {
        await write(request, body, [body])
        return { body: {} }
      })
      .add(lexSpace.applyWrites, async ({ input: { body }, request }) => {
        await write(
          request,
          body,
          body.writes.map((op) => ({
            collection: op.collection,
            rkey: op.rkey ?? nextTid(),
            value: 'value' in op ? (op.value as LexMap) : undefined,
          })),
        )
        return { body: {} }
      })
      .add(lexSpace.clearRecords, ({ input: { body }, request }) => {
        if (this.#session(request).did !== body.repo) {
          throw new LexServerAuthError(
            'AuthenticationRequired',
            'Not your repo',
          )
        }
        const stored = this.#repo(body.space, body.repo)
        stored.clear()
        this.#sequence(stored)
        return { body: {} }
      })
  }

  // The reads of a repo, which its PDS serves.
  #addRepoMethods() {
    this.#router
      .add(lexSpace.getRecord, async ({ params, request }) => {
        const { account, stored } = await this.#readable(request, params)
        const record = stored?.records.get(
          `${params.collection}/${params.rkey}`,
        )
        if (!stored || !record) {
          throw new LexServerError(400, {
            error: 'RecordNotFound',
            message: 'Record not found',
          })
        }
        const uri = stored.uri(record)
        const mac = this.#macParams(request, account, RECORD_MAC_PROFILE)
        return {
          body: { uri, cid: record.cid.toString(), value: record.value },
          headers: mac && createRecordMacHeaders(uri, record.cid, mac).headers,
        }
      })
      .add(lexSpace.listRecords, async ({ params, request }) => {
        const { stored } = await this.#readable(request, params)
        const { collection, limit = 50, cursor, excludeValues } = params
        const matching = (stored?.sorted() ?? [])
          .filter((r) => !collection || r.collection === collection)
          .filter((r) => !cursor || `${r.collection}/${r.rkey}` > cursor)
        const page = matching.slice(0, limit)
        const last = page.at(-1)
        return {
          body: {
            records: page.map((r) => ({
              collection: r.collection,
              rkey: r.rkey,
              cid: r.cid.toString(),
              value: excludeValues ? undefined : r.value,
            })),
            cursor:
              last && matching.length > limit
                ? `${last.collection}/${last.rkey}`
                : undefined,
          },
        }
      })
      .add(lexSpace.getLatestCommit, async ({ params, request }) => {
        const { account, ...read } = await this.#readable(request, params)
        const stored = this.#committed(read.stored, params.repo)
        const { commit, headers } = this.#commitMac(request, account, stored)
        return { body: { commit }, headers }
      })
      .add(lexSpace.listRepoOps, async ({ params, request }) => {
        const { account, ...read } = await this.#readable(request, params)
        const stored = this.#committed(read.stored, params.repo)
        const { since, limit = 100, cursor, excludeValues } = params
        const start = cursor ? Number(cursor) : 0
        const ops = stored.ops.filter((op) => !since || op.rev > since)
        const page = ops.slice(start, start + limit)
        const { commit, headers } = this.#commitMac(request, account, stored)
        return {
          body: {
            ops: page.map((op) => {
              const current = stored.records.get(`${op.collection}/${op.rkey}`)
              // Only the current value of a record is inlined.
              const inline =
                !excludeValues && op.cid && current?.cid.equals(op.cid)
              return {
                ...op,
                cid: op.cid?.toString() ?? null,
                prev: op.prev?.toString() ?? null,
                value: inline ? current!.value : undefined,
              }
            }),
            commit,
            cursor:
              start + limit < ops.length ? String(start + limit) : undefined,
          },
          headers,
        }
      })
      .add(lexSpace.getRepo, async ({ params, request }) => {
        const { account, ...read } = await this.#readable(request, params)
        const stored = this.#committed(read.stored, params.repo)
        const { commit, headers } = this.#commitMac(request, account, stored)
        const records = await Promise.all(
          stored
            .sorted()
            .map((r) => serializeRecord(r.collection, r.rkey, r.value)),
        )
        return {
          encoding: 'application/vnd.dasl.star' as const,
          body: await ui8ConcatAsync(writeRepoStar(commit, records)),
          headers,
        }
      })
      .add(lexSpace.getBlob, async ({ params, request }) => {
        const { stored } = await this.#readable(request, params)
        const bytes = stored?.blobs.get(params.cid)
        if (!bytes) {
          throw new LexServerError(400, {
            error: 'BlobNotFound',
            message: 'Blob not found',
          })
        }
        return {
          encoding: 'application/octet-stream' as const,
          body: bytes.slice(),
        }
      })
      .add(lexSpace.listBlobs, async ({ params, request }) => {
        const { stored } = await this.#readable(request, params)
        return { body: { cids: [...(stored?.blobs.keys() ?? [])] } }
      })
  }

  // The methods of the space host (the authority's PDS).
  #addSpaceMethods() {
    const governed = (request: Request, uri: SpaceRefString) => {
      const space = this.#spaces.get(uri)
      if (!space || new URL(request.url).origin !== space.authority.pds) {
        throw new LexServerError(400, {
          error: 'SpaceNotFound',
          message: `Space not found: ${uri}`,
        })
      }
      return space
    }

    this.#router
      .add(
        lexSpace.authorizeSpaceSync,
        async ({ input: { body }, request }) => {
          const space = governed(request, body.space)
          const writers = [...space.writers.values()]
          return {
            body: {
              credential: await createSpaceCredential({
                iss: space.authority.did,
                sub: body.space,
                keyId: body.credentialKey as DidString,
                keypair: await this.#credentialKey,
              }),
              spaceRev: writers.at(-1)?.spaceRev,
            },
          }
        },
      )
      .add(lexSpace.listWriters, async ({ params, request }) => {
        const space = governed(request, params.space)
        await this.#checkCredential(request, params.space, space.authority.did)
        const { limit = 100, cursor } = params
        const writers = [...space.writers.values()].filter(
          (w) => !cursor || w.spaceRev > cursor,
        )
        const page = writers.slice(0, limit)
        return {
          body: {
            repos: page,
            cursor: writers.length > limit ? page.at(-1)!.spaceRev : undefined,
          },
        }
      })
      .add(lexSpace.getSpace, ({ params, request }) => ({
        body: {
          space: params.space,
          policy: this.#managed(request, params.space).policy,
        },
      }))
      .add(lexSpace.updateSpace, ({ input: { body }, request }) => {
        const space = this.#managed(request, body.space)
        // A policy of another type discards the state of the previous one.
        if (space.policy.$type !== body.policy.$type) space.members.clear()
        space.policy = body.policy
        return {}
      })
      .add(lexSpace.deleteSpace, ({ input: { body }, request }) => {
        const space = this.#managed(request, body.space)
        this.#spaces.delete(body.space)
        this.#repos.delete(`${body.space} ${space.authority.did}`)
        return {}
      })
      .add(lexSpace.removeWriter, ({ input: { body }, request }) => {
        const { writers } = this.#managed(request, body.space)
        if (writers.has(body.repo)) {
          writers.delete(body.repo)
          writers.set(
            body.repo,
            repoRemoved.$build({ repo: body.repo, spaceRev: nextTid() }),
          )
        }
        return {}
      })
      .add(memberspace.putMembers, ({ input: { body }, request }) => {
        const members = this.#members(request, body.space)
        for (const member of body.members) members.set(member.did, member)
        return {}
      })
      .add(memberspace.removeMembers, ({ input: { body }, request }) => {
        const members = this.#members(request, body.space)
        for (const did of body.dids) members.delete(did)
        return {}
      })
      .add(memberspace.listMembers, ({ params, request }) => ({
        body: { members: [...this.#members(request, params.space).values()] },
      }))
  }
}
