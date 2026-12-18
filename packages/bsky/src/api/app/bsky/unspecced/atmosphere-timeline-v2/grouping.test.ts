import { assert, describe, expect, it, test } from 'vitest'
import { DAY, MINUTE as minute } from '@atproto/common'
import {
  type AtUriString,
  type DidString,
  atUri,
  toDatetimeString,
} from '@atproto/lex'
import { app, site, social } from '../../../../../lexicons/index.js'
import {
  type TimelineActivity,
  type TimelineHydration,
  groupAtmosphereActivities,
  referencedActors,
} from './grouping.js'

const timeline = app.bsky.unspecced.getAtmosphereTimelineV2
const cid = 'bafyreie5sviu7eeu3vf6n3lrlmqef2vdlwmgzd6zpolov56agdxtshdpda'
const now = Date.parse('2026-10-29T12:00:00.000Z')
const author = 'did:plc:author'
const doc = atUri(author, site.standard.document.$type, 'doc')
const gallery = atUri(author, social.grain.gallery.$type, 'gallery')

function activity(
  actor: DidString,
  collection: string,
  rkey: string,
  age: number,
  target?: AtUriString,
  groupable = true,
): TimelineActivity {
  const uri: AtUriString = `at://${actor}/${collection}/${rkey}`
  return {
    ref: { uri, cid },
    collection: collection as TimelineActivity['collection'],
    actor,
    sortedAt: now - age,
    subject: target ?? uri,
    creation: target === undefined,
    groupable,
  }
}

const recommend = (
  actor: DidString,
  rkey: string,
  age: number,
  target: AtUriString = doc,
) => activity(actor, site.standard.graph.recommend.$type, rkey, age, target)

const hydration: TimelineHydration = {
  subject: ({ subject }) =>
    timeline.activitySubject.$build({
      ref: { uri: subject, cid },
      view: app.bsky.embed.external.viewArticle.$build({
        uri: 'https://example.com/article',
        title: subject,
        description: '',
      }),
    }),
}

const group = (activities: TimelineActivity[]) =>
  groupAtmosphereActivities(activities, now, hydration)

describe('groupAtmosphereActivities', () => {
  it('attaches same-page activity to creations, which keep their own position', () => {
    const newer = activity(author, site.standard.document.$type, 'newer', 0)
    const recommendations = [
      recommend('did:plc:a', 'a', minute),
      recommend('did:plc:b', 'b', 2 * minute),
    ]
    const article = activity(author, site.standard.document.$type, 'doc', DAY)
    const favorite = activity(
      'did:plc:d',
      social.grain.favorite.$type,
      'fav',
      DAY + minute,
      gallery,
    )
    const galleryCreation = activity(
      author,
      social.grain.gallery.$type,
      'gallery',
      2 * DAY,
    )

    const feed = group([
      newer,
      ...recommendations,
      article,
      favorite,
      galleryCreation,
    ])

    expect(feed).toMatchObject([
      { $type: timeline.activityItem.$type, ref: newer.ref },
      {
        $type: timeline.activityItem.$type,
        ref: article.ref,
        indexedAt: new Date(article.sortedAt).toISOString(),
        actor: author,
        subject: { ref: { uri: doc } },
        relatedActivity: recommendations.map(({ ref, collection, actor }) => ({
          ref,
          collection,
          actor,
        })),
      },
      {
        $type: timeline.activityItem.$type,
        ref: galleryCreation.ref,
        relatedActivity: [{ ref: favorite.ref }],
      },
    ])
    expect(feed[0]).toMatchObject({ relatedActivity: undefined })
  })

  it('groups activity targeting an earlier-page subject by at least two actors', () => {
    const recommendations = [
      recommend('did:plc:a', 'a', 0),
      recommend('did:plc:b', 'b', DAY),
      recommend('did:plc:a', 'a2', 2 * DAY),
    ]
    const [single] = group([recommend('did:plc:a', 'only', 0)])

    expect(group(recommendations)).toMatchObject([
      {
        $type: timeline.activitySubjectGroup.$type,
        collection: site.standard.graph.recommend.$type,
        indexedAt: new Date(now).toISOString(),
        subject: { ref: { uri: doc } },
        // a's repeat recommendation counts once.
        activities: recommendations
          .slice(0, 2)
          .map(({ ref, actor }) => ({ ref, actor })),
      },
    ])
    expect(single).toMatchObject({ $type: timeline.activityItem.$type })
  })

  it('actor-groups creations without related activity and actions by one actor', () => {
    const articles = [0, 1, 2].map((i) =>
      activity(author, site.standard.document.$type, `doc${i}`, i * minute),
    )
    const subscriptions = [0, 1].map((i) =>
      activity(
        'did:plc:reader',
        site.standard.graph.subscription.$type,
        `sub${i}`,
        (i + 5) * minute,
        atUri(author, site.standard.publication.$type, `pub${i}`),
      ),
    )
    const otherDoc = atUri(author, site.standard.document.$type, 'other')
    const recommendations = [
      recommend('did:plc:reader', 'r1', 10 * minute),
      recommend('did:plc:reader', 'r2', 11 * minute, otherDoc),
    ]

    expect(
      group([...articles, ...subscriptions, ...recommendations]),
    ).toMatchObject([
      {
        $type: timeline.activityActorGroup.$type,
        actor: author,
        subjects: articles.map(({ subject }) => ({ ref: { uri: subject } })),
        activities: articles.map(({ ref }) => ({ ref, subject: ref.uri })),
      },
      {
        $type: timeline.activityActorGroup.$type,
        actor: 'did:plc:reader',
        collection: site.standard.graph.subscription.$type,
        subjects: subscriptions.map(({ subject }) => ({
          ref: { uri: subject },
        })),
        activities: subscriptions.map(({ ref, subject }) => ({ ref, subject })),
      },
      {
        $type: timeline.activityActorGroup.$type,
        collection: site.standard.graph.recommend.$type,
        subjects: [{ ref: { uri: doc } }, { ref: { uri: otherDoc } }],
        activities: recommendations.map(({ ref, subject }) => ({
          ref,
          subject,
        })),
      },
    ])
  })

  test.each(
    [1, 2, 3, 4].flatMap((count) =>
      [site.standard.document.$type, site.standard.graph.recommend.$type].map(
        (collection) => ({ count, collection }),
      ),
    ),
  )(
    'returns up to three newest subjects for $count $collection activities',
    ({ count, collection }) => {
      const input = Array.from({ length: count }, (_, i) =>
        activity(
          author,
          collection,
          `activity${i}`,
          i * minute,
          collection === site.standard.graph.recommend.$type
            ? atUri('did:plc:other', site.standard.document.$type, `doc${i}`)
            : undefined,
        ),
      )
      const feed = group(input)
      expect(feed).toHaveLength(1)
      const [entry] = feed
      if (count === 1) {
        assert(timeline.activityItem.$isTypeOf(entry))
        expect(entry.subject).toEqual(hydration.subject(input[0]))
        return
      }
      assert(timeline.activityActorGroup.$isTypeOf(entry))
      expect(entry.subjects).toEqual(input.slice(0, 3).map(hydration.subject))
      expect(entry.activities).toEqual(
        input.map((item) =>
          timeline.activityActorGroupItem.$build({
            ref: item.ref,
            indexedAt: toDatetimeString(item.sortedAt),
            subject: item.subject,
          }),
        ),
      )
    },
  )

  it("counts an actor's repeats of one action on one subject once, at the newest", () => {
    const documents = ['first', 'second', 'third', 'fourth'].map((rkey) =>
      atUri(author, site.standard.document.$type, rkey),
    )
    const input = [0, 0, 1, 1, 2, 3].map((index, i) =>
      recommend(author, `rec${i}`, i * minute, documents[index]),
    )
    const [entry] = group(input)
    assert(timeline.activityActorGroup.$isTypeOf(entry))
    expect(entry.subjects).toEqual(
      [input[0], input[2], input[4]].map(hydration.subject),
    )
    expect(entry.activities.map(({ ref }) => ref)).toEqual(
      [input[0], input[2], input[4], input[5]].map(({ ref }) => ref),
    )

    const repeats = [recommend(author, 'a', 0), recommend(author, 'b', minute)]
    expect(group(repeats)).toMatchObject([
      { $type: timeline.activityItem.$type, ref: repeats[0].ref },
    ])
  })

  test.each([
    { unavailable: [0], expected: [1, 2, 3] },
    { unavailable: [1], expected: [0, 2, 3] },
    { unavailable: [0, 1, 2, 3], expected: [4] },
    { unavailable: [0, 1, 2, 3, 4], expected: [] },
  ])(
    'skips unavailable subjects at $unavailable when filling actor groups',
    ({ unavailable, expected }) => {
      const input = Array.from({ length: 5 }, (_, i) =>
        activity(author, site.standard.document.$type, `doc${i}`, i * minute),
      )
      const missing = new Set(unavailable.map((i) => input[i].subject))
      const feed = groupAtmosphereActivities(input, now, {
        subject: (item) =>
          missing.has(item.subject) ? undefined : hydration.subject(item),
      })
      if (!expected.length) {
        expect(feed).toEqual([])
        return
      }
      expect(feed).toHaveLength(1)
      const [entry] = feed
      assert(timeline.activityActorGroup.$isTypeOf(entry))
      expect(entry.indexedAt).toBe(new Date(input[0].sortedAt).toISOString())
      expect(entry.subjects).toEqual(
        expected.map((i) => hydration.subject(input[i])),
      )
      expect(entry.activities.map(({ ref }) => ref)).toEqual(
        input.map(({ ref }) => ref),
      )
    },
  )

  test.each(
    [150, 151, 302].flatMap((count) =>
      [site.standard.document.$type, site.standard.graph.recommend.$type].map(
        (collection) => ({ count, collection }),
      ),
    ),
  )(
    'caps actor groups at 150 activities without losing any of $count $collection activities',
    ({ count, collection }) => {
      const input = Array.from({ length: count }, (_, i) =>
        activity(
          author,
          collection,
          `activity${i}`,
          i,
          collection === site.standard.graph.recommend.$type
            ? atUri('did:plc:other', site.standard.document.$type, `doc${i}`)
            : undefined,
        ),
      )
      const feed = group(input)
      const refs = feed.flatMap((entry, i) => {
        const members = input.slice(i * 150, (i + 1) * 150)
        if (members.length === 1) {
          assert(timeline.activityItem.$isTypeOf(entry))
          expect(entry.ref).toEqual(members[0].ref)
          expect(entry.subject.ref.uri).toBe(members[0].subject)
          return [entry.ref]
        }
        assert(timeline.activityActorGroup.$isTypeOf(entry))
        expect(entry.activities).toHaveLength(members.length)
        expect(entry.subjects.map(({ ref }) => ref.uri)).toEqual(
          members.slice(0, 3).map(({ subject }) => subject),
        )
        expect(entry.activities.map(({ subject }) => subject)).toEqual(
          members.map(({ subject }) => subject),
        )
        return entry.activities.map(({ ref }) => ref)
      })

      expect(feed).toHaveLength(Math.ceil(count / 150))
      expect(refs).toEqual(input.map(({ ref }) => ref))
    },
  )

  it('leaves activity that may not be actor-grouped standalone', () => {
    const subscribedArticles = [0, 1].map((i) =>
      activity(
        author,
        site.standard.document.$type,
        `d${i}`,
        i,
        undefined,
        false,
      ),
    )

    expect(group(subscribedArticles)).toMatchObject(
      subscribedArticles.map(({ ref }) => ({
        $type: timeline.activityItem.$type,
        ref,
      })),
    )
  })
})

describe('referencedActors', () => {
  it('includes each header actor and the newest three actors per related collection or subject group', () => {
    const readers = ['a', 'b', 'c', 'd'].map(
      (name) => `did:plc:${name}` as DidString,
    )
    const feed = group([
      activity(author, site.standard.document.$type, 'doc', 0),
      ...readers.map((reader, i) => recommend(reader, `rec${i}`, i + 1)),
      ...readers.map((reader, i) =>
        // A hypothetical second collection targeting the article.
        activity(reader, 'com.example.mention', `mention${i}`, i + 10, doc),
      ),
      ...['e', 'e', 'f', 'g', 'h'].map((name, i) =>
        recommend(
          `did:plc:${name}`,
          `other${i}`,
          i + 20,
          atUri(author, site.standard.document.$type, 'earlier'),
        ),
      ),
    ])

    expect(feed.map(({ $type }) => $type)).toEqual([
      timeline.activityItem.$type,
      timeline.activitySubjectGroup.$type,
    ])
    expect(referencedActors(feed)).toEqual([
      author,
      ...readers.slice(0, 3),
      'did:plc:e',
      'did:plc:f',
      'did:plc:g',
    ])
  })
})
