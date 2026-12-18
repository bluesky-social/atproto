import { describe, expect, it } from 'vitest'
import { currentDatetimeString } from '@atproto/lex-schema'
import type { DidString } from '@atproto/syntax'
import { com, tools } from '../../lexicons/index.js'
import { ModerationEventSubscription } from './moderation-event-subscription.js'

type ModEventView = tools.ozone.moderation.defs.ModEventView
type TakedownDataPlane = ConstructorParameters<
  typeof ModerationEventSubscription
>[0]['dataplane']

const modDefs = tools.ozone.moderation.defs

const alice = 'did:example:alice'
const postUri = `at://${alice}/app.bsky.feed.post/3kq2a3b4c5d6e`
const postCid = 'bafyreid6c2mfvztew4wrg7ld3m4o4ssbxz4miklv7u46mko3sjqdvaxzfa'
const blobCid = 'bafkreigh2akiscaildc5tww2o3w4g5ucuzji75ltsiqg2wfswnns66cinu'

describe(ModerationEventSubscription, () => {
  it('queries Ozone like the production dataplane does', async () => {
    const ozone = stubOzone([])
    await using sub = subscription(ozone, stubDataplane())

    await sub.processAll()

    const [request] = ozone.requests
    expect(request.headers.get('authorization')).toBe(
      `Basic ${Buffer.from('admin:admin-pass').toString('base64')}`,
    )
    const params = new URL(request.url).searchParams
    expect(params.get('sortDirection')).toBe('asc')
    expect(params.getAll('types')).toEqual([
      modDefs.modEventTakedown.$type,
      modDefs.modEventReverseTakedown.$type,
      modDefs.modEventTag.$type,
      modDefs.ageAssuranceOverrideEvent.$type,
      modDefs.ageAssurancePurgeEvent.$type,
    ])
  })

  it('applies takedowns and their reversals', async () => {
    const takedown = modDefs.modEventTakedown.$build({})
    const reversal = modDefs.modEventReverseTakedown.$build({})
    const ozone = stubOzone([
      view(1, takedown, repo(alice)),
      view(
        2,
        modDefs.modEventTakedown.$build({ durationInHours: 24 }),
        repo(alice),
      ),
      view(3, takedown, post(), [blobCid]),
      view(4, reversal, post(), [blobCid]),
      view(5, reversal, repo(alice)),
    ])
    const dataplane = stubDataplane()
    await using sub = subscription(ozone, dataplane)

    await sub.processAll()

    expect(dataplane.calls).toEqual([
      ['takedownActor', { did: alice, ref: 'BSKY-TAKEDOWN-1' }],
      ['takedownActor', { did: alice, ref: 'BSKY-SUSPEND-2' }],
      ['takedownRecord', { recordUri: postUri, ref: 'BSKY-TAKEDOWN-3' }],
      ['takedownBlob', { did: alice, cid: blobCid, ref: 'BSKY-TAKEDOWN-3' }],
      ['untakedownRecord', { recordUri: postUri }],
      ['untakedownBlob', { did: alice, cid: blobCid }],
      ['untakedownActor', { did: alice }],
    ])
  })

  it('applies each event once, across pages and polls', async () => {
    const takedown = modDefs.modEventTakedown.$build({})
    const dids = Array.from(
      { length: 150 },
      (_, i): DidString => `did:example:user${i + 1}`,
    )
    const events = dids.map((did, i) => view(i + 1, takedown, repo(did)))
    const ozone = stubOzone(events)
    const dataplane = stubDataplane()
    await using sub = subscription(ozone, dataplane)

    await sub.processAll()
    await sub.processAll()
    events.push(view(151, takedown, repo(alice)))
    await sub.processAll()

    expect(dataplane.calls).toEqual([
      ...dids.map((did, i) => [
        'takedownActor',
        { did, ref: `BSKY-TAKEDOWN-${i + 1}` },
      ]),
      ['takedownActor', { did: alice, ref: 'BSKY-TAKEDOWN-151' }],
    ])
  })

  it('applies the events of a page again after failing to', async () => {
    const ozone = stubOzone([
      view(1, modDefs.modEventTakedown.$build({}), repo(alice)),
    ])
    const dataplane = stubDataplane()
    await using sub = subscription(ozone, dataplane)

    dataplane.unavailable = true
    await expect(sub.processAll()).rejects.toThrow('dataplane unavailable')
    dataplane.unavailable = false
    await sub.processAll()

    expect(dataplane.calls).toEqual([
      ['takedownActor', { did: alice, ref: 'BSKY-TAKEDOWN-1' }],
    ])
  })
})

function subscription(
  ozone: ReturnType<typeof stubOzone>,
  dataplane: ReturnType<typeof stubDataplane>,
) {
  return new ModerationEventSubscription({
    ozoneUrl: 'https://ozone.example',
    ozoneAdminPassword: 'admin-pass',
    dataplane: dataplane.client,
    fetch: ozone.fetch,
  })
}

// Answers queryEvents as Ozone does, ascending, with the last event's id as
// the cursor.
function stubOzone(events: ModEventView[]) {
  const requests: Request[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    const params = new URL(request.url).searchParams
    const after = Number(params.get('cursor') ?? 0)
    const page = events
      .filter(({ id }) => id > after)
      .slice(0, Number(params.get('limit')))
    return Response.json({ events: page, cursor: page.at(-1)?.id.toString() })
  }
  return { fetch, requests }
}

function stubDataplane() {
  const stub = {
    calls: [] as [string, unknown][],
    unavailable: false,
  }
  const method = (name: string) => async (req: unknown) => {
    if (stub.unavailable) throw new Error('dataplane unavailable')
    stub.calls.push([name, req])
    return {} as never
  }
  const client: TakedownDataPlane = {
    takedownActor: method('takedownActor'),
    takedownRecord: method('takedownRecord'),
    takedownBlob: method('takedownBlob'),
    untakedownActor: method('untakedownActor'),
    untakedownRecord: method('untakedownRecord'),
    untakedownBlob: method('untakedownBlob'),
  }
  return Object.assign(stub, { client })
}

function view(
  id: number,
  event: ModEventView['event'],
  subject: ModEventView['subject'],
  subjectBlobCids: string[] = [],
): ModEventView {
  return {
    id,
    event,
    subject,
    subjectBlobCids,
    createdBy: 'did:example:moderator',
    createdAt: currentDatetimeString(),
  }
}

function repo(did: DidString) {
  return com.atproto.admin.defs.repoRef.$build({ did })
}

function post() {
  return com.atproto.repo.strongRef.$build({ uri: postUri, cid: postCid })
}
