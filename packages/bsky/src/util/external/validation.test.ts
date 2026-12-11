import { describe, expect, it, test } from 'vitest'
import {
  type AtUriString,
  type TypedLexMap,
  atUri,
  parseCid,
} from '@atproto/lex'
import {
  type ExactRecordKey,
  type ExternalRecord,
  type WebpageAssociation,
  genericRecordKey,
} from '../../hydration/external.js'
import { HydrationMap } from '../../hydration/util.js'
import { app, place, site, social } from '../../lexicons/index.js'
import {
  requiresWebpageAssociations,
  validateExternalEmbed,
  validateExternalEmbedRecord,
} from './validation.js'

const author = 'did:plc:author'
const docUri = atUri(author, site.standard.document.$type, 'article')
const pubUri = atUri(author, site.standard.publication.$type, 'publication')
const cid = 'bafyreie5sviu7eeu3vf6n3lrlmqef2vdlwmgzd6zpolov56agdxtshdpda'
const otherCid = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const docRef = { uri: docUri, cid }
const pubRef = { uri: pubUri, cid }
const pubUrl = 'https://example.com/blog'
const docUrl = `${pubUrl}/article`
const publishedAt = '2026-01-01T00:00:00.000Z'

function info(record: TypedLexMap, version = cid): ExternalRecord {
  return {
    record,
    cid: version,
    indexedAt: new Date(publishedAt),
    sortedAt: new Date(publishedAt),
    takedownRef: undefined,
  }
}

function stateOf() {
  const document = info(
    site.standard.document.$build({
      site: pubUri,
      path: '/article',
      title: 'Article',
      publishedAt,
    }),
  )
  const publication = info(
    site.standard.publication.$build({ name: 'Publication', url: pubUrl }),
  )
  return {
    externalRecords: new HydrationMap<AtUriString, ExternalRecord>([
      [docUri, document],
      [pubUri, publication],
    ]),
    externalRecordsByRef: new HydrationMap<ExactRecordKey, ExternalRecord>([
      [genericRecordKey(docRef), document],
      [genericRecordKey(pubRef), publication],
    ]),
  }
}

describe(validateExternalEmbed, () => {
  describe('webpage associations', () => {
    const observed = (uris: string[]): WebpageAssociation => ({
      found: true,
      finalUrl: docUrl,
      uris,
    })
    const withAssociation = (association?: WebpageAssociation) => ({
      ...stateOf(),
      webpageAssociations: new HydrationMap<string, WebpageAssociation>(
        association ? [[docUrl, association]] : [],
      ),
    })

    test.each([
      { note: 'no lookup result', association: undefined, status: 'unknown' },
      {
        note: 'no saved observation',
        association: { found: false } as const,
        status: 'unknown',
      },
      {
        note: 'a declaration of the record',
        association: observed([pubUri, docUri]),
        status: 'pass',
      },
      {
        note: 'a successful empty observation',
        association: observed([]),
        status: 'fail',
      },
      {
        note: 'a declaration of another record',
        association: observed([pubUri]),
        status: 'fail',
      },
    ])('display with $note is $status', ({ association, status }) => {
      const result = validateExternalEmbed({
        surface: 'display',
        ref: docRef,
        url: docUrl,
        state: withAssociation(association),
      })
      expect(result.status).toBe(status)
      if (result.status === 'fail') {
        expect(result.errors).toEqual([
          { code: 'WebpageAssociationMismatch', message: expect.any(String) },
        ])
      }
    })

    it('does not apply webpage associations to compose', () => {
      expect(
        validateExternalEmbed({
          surface: 'compose',
          ref: docRef,
          url: docUrl,
          state: withAssociation(observed([])),
        }),
      ).toEqual({ status: 'pass' })
    })

    test.each([
      { uri: docUri, expected: true },
      { uri: pubUri, expected: true },
      {
        uri: atUri(author, place.stream.livestream.$type, 'live'),
        expected: true,
      },
      {
        uri: atUri(author, social.grain.gallery.$type, 'gallery'),
        expected: false,
      },
      { uri: atUri(author, app.bsky.feed.post.$type, 'post'), expected: false },
    ])('$uri requires webpage associations: $expected', ({ uri, expected }) => {
      expect(requiresWebpageAssociations({ uri })).toBe(expected)
    })
  })

  test.each([
    { surface: 'compose', status: 'pass' },
    // Display awaits optimistic webpage associations.
    { surface: 'display', status: 'unknown' },
  ] as const)(
    'accepts publication subpaths on $surface',
    ({ surface, status }) => {
      expect(
        validateExternalEmbed({
          surface,
          ref: pubRef,
          url: `${pubUrl}/section?reader=1#part`,
          state: stateOf(),
        }),
      ).toEqual({ status })
    },
  )

  it('does not use a missing pin’s latest version to avoid a validation error', () => {
    const state = stateOf()
    state.externalRecordsByRef.delete(genericRecordKey(docRef))
    expect(
      validateExternalEmbed({
        surface: 'compose',
        ref: docRef,
        url: docUrl,
        state,
      }),
    ).toEqual({
      status: 'fail',
      errors: [{ code: 'RecordUnavailable', message: expect.any(String) }],
    })
  })
})

describe(validateExternalEmbedRecord, () => {
  it.each([
    { ref: { uri: docUri }, url: docUrl },
    { ref: docRef, url: docUrl },
    { ref: { uri: pubUri }, url: pubUrl },
    { ref: pubRef, url: pubUrl },
  ])('validates a latest or pinned Standard.site root: %j', ({ ref, url }) => {
    const state = stateOf()
    expect(validateExternalEmbedRecord({ ref, url, state })).toBe(true)
    expect(
      validateExternalEmbedRecord({ ref, url: 'https://other.example', state }),
    ).toBe(false)
  })

  it('validates the selected pin rather than the latest version at that URI', () => {
    const state = stateOf()
    const latestUrl = 'https://other.example/latest'
    state.externalRecords.set(
      docUri,
      info(
        site.standard.document.$build({
          site: 'https://other.example',
          path: '/latest',
          title: 'Latest',
          publishedAt,
        }),
        otherCid,
      ),
    )
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
    ).toBe(true)
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: latestUrl, state }),
    ).toBe(false)
    expect(
      validateExternalEmbedRecord({
        ref: { uri: docUri },
        url: latestUrl,
        state,
      }),
    ).toBe(true)
  })

  it.each(['missing', 'nulled'])(
    'never falls back to latest for a %s pin',
    (status) => {
      const state = stateOf()
      const key = genericRecordKey(docRef)
      if (status === 'missing') state.externalRecordsByRef.delete(key)
      else state.externalRecordsByRef.set(key, null)
      expect(
        validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
      ).toBe(false)
      expect(
        validateExternalEmbedRecord({
          ref: { uri: docUri },
          url: docUrl,
          state,
        }),
      ).toBe(true)
    },
  )

  it('uses the latest publication dependency, not an authored publication pin', () => {
    const state = stateOf()
    state.externalRecords.set(
      pubUri,
      info(
        site.standard.publication.$build({
          name: 'Moved',
          url: 'https://new.example/blog',
        }),
        otherCid,
      ),
    )
    expect(
      validateExternalEmbedRecord({
        ref: docRef,
        url: 'https://new.example/blog/article',
        state,
      }),
    ).toBe(true)
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
    ).toBe(false)
    expect(
      validateExternalEmbedRecord({ ref: pubRef, url: pubUrl, state }),
    ).toBe(true)
  })

  it('rejects a missing publication instead of substituting an unrelated one', () => {
    const state = stateOf()
    const publication = state.externalRecords.get(pubUri)!
    state.externalRecords.delete(pubUri)
    state.externalRecords.set(
      atUri(author, site.standard.publication.$type, 'other'),
      publication,
    )
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
    ).toBe(false)
  })

  it('accepts a web-URL document without a publication, independently of its title', () => {
    const state = stateOf()
    state.externalRecordsByRef.set(
      genericRecordKey(docRef),
      info(
        site.standard.document.$build({
          site: pubUrl,
          path: '/article',
          title: '',
          publishedAt,
        }),
      ),
    )
    state.externalRecords.delete(pubUri)
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
    ).toBe(true)
  })

  it('rejects a record whose type does not match its collection', () => {
    const state = stateOf()
    state.externalRecordsByRef.set(
      genericRecordKey(docRef),
      info(
        social.grain.gallery.$build({
          title: 'Gallery',
          createdAt: publishedAt,
        }),
      ),
    )
    expect(
      validateExternalEmbedRecord({ ref: docRef, url: docUrl, state }),
    ).toBe(false)
  })

  describe('Grain galleries', () => {
    test.each([
      [
        `https://grain.social/profile/${author}/gallery/gallery`,
        ['grain.social'],
        true,
      ],
      [
        `https://grain.social/profile/${encodeURIComponent(author)}/gallery/gallery`,
        ['grain.social'],
        true,
      ],
      [
        'https://grain.social/profile/did:plc:victim/gallery/gallery',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/did%3Aplc%3Avictim/gallery/gallery',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/%ZZ/gallery/gallery',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/alice.test/gallery/gallery',
        ['grain.social'],
        true,
      ],
      [
        'https://grain.social/profile/alice.test/gallery/gallery/?view=grid#photos',
        ['grain.social'],
        true,
      ],
      [
        'https://grain.social/profile/alice.test/gallery/other',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/alice.test/gallery/gallery-other',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/alice.test/gallery/gallery/photo',
        ['grain.social'],
        false,
      ],
      [
        'https://grain.social/profile/alice.test/gallery',
        ['grain.social'],
        false,
      ],
      ['https://grain.social/gallery', ['grain.social'], false],
      ['https://grain.social/other/gallery/gallery', ['grain.social'], false],
      ['https://grain.social/profile/alice.test/gallery/gallery', [], false],
      [
        'http://grain.social/profile/alice.test/gallery/gallery',
        ['grain.social'],
        false,
      ],
      [
        'https://sub.grain.social/profile/alice.test/gallery/gallery',
        ['*.grain.social'],
        false,
      ],
      [
        'https://grain.social.evil/profile/alice.test/gallery/gallery',
        ['grain.social.evil'],
        false,
      ],
      [
        'https://other.example/profile/alice.test/gallery/gallery',
        ['other.example'],
        false,
      ],
    ] as const)(
      'checks the gallery DID, rkey, host and configured allowlist: %s',
      (url, safeDomains, expected) => {
        const state = stateOf()
        const uri = atUri(author, social.grain.gallery.$type, 'gallery')
        const ref = { uri, cid }
        state.externalRecordsByRef.set(
          genericRecordKey(ref),
          info(
            social.grain.gallery.$build({
              title: 'Gallery',
              createdAt: publishedAt,
            }),
          ),
        )
        expect(
          validateExternalEmbedRecord({ ref, url, state, safeDomains }),
        ).toBe(expected)
      },
    )
  })

  describe('Streamplace livestreams', () => {
    const cases: {
      name: string
      url: string
      expected: boolean
      fields?: Partial<place.stream.livestream.Main>
      safeDomains?: string[]
    }[] = [
      {
        name: 'canonical URL',
        url: 'https://live.example/alice',
        expected: true,
      },
      {
        name: 'child path',
        url: 'https://live.example/alice/watch',
        expected: true,
      },
      {
        name: 'query and fragment',
        url: 'https://live.example/alice?watch=1#player',
        expected: true,
      },
      {
        name: 'neighboring path',
        url: 'https://live.example/alice-other',
        expected: false,
      },
      {
        name: 'hostname suffix',
        url: 'https://live.example.evil/alice',
        expected: false,
      },
      {
        name: 'other allowlisted origin',
        url: 'https://other.example/alice',
        expected: false,
      },
      { name: 'HTTP embed', url: 'http://live.example/alice', expected: false },
      {
        name: 'canonical URL takes precedence over replication URL',
        url: 'https://replication.example/alice',
        expected: false,
      },
      {
        name: 'missing canonical URL',
        url: 'https://replication.example/alice/watch',
        fields: { canonicalUrl: undefined },
        expected: true,
      },
      {
        name: 'non-HTTP canonical URL',
        url: 'https://replication.example/alice/watch',
        fields: { canonicalUrl: 'ftp://live.example/alice' },
        expected: true,
      },
      {
        name: 'no usable record URL',
        url: 'https://live.example/alice',
        fields: { canonicalUrl: undefined, url: undefined },
        expected: false,
      },
      {
        name: 'trailing slash on canonical URL',
        url: 'https://live.example/alice',
        fields: { canonicalUrl: 'https://live.example/alice/' },
        expected: true,
      },
      {
        name: 'different port',
        url: 'https://live.example/alice',
        fields: { canonicalUrl: 'https://live.example:8443/alice' },
        expected: false,
      },
      {
        name: 'oversized thumbnail',
        url: 'https://live.example/alice',
        fields: {
          thumb: {
            $type: 'blob',
            ref: parseCid(
              'bafkreigh2akiscaildc5tww2o3w4g5ucuzji75ltsiqg2wfswnns66cinu',
            ),
            mimeType: 'image/jpeg',
            size: 1_000_001,
          },
        },
        expected: true,
      },
      {
        name: 'empty configured allowlist',
        url: 'https://live.example/alice',
        safeDomains: [],
        expected: false,
      },
    ]
    it.each(cases)('$name', ({ url, expected, fields, safeDomains }) => {
      const state = stateOf()
      const uri = atUri(author, place.stream.livestream.$type, 'live')
      const ref = { uri, cid }
      state.externalRecordsByRef.set(
        genericRecordKey(ref),
        info(
          place.stream.livestream.$build({
            title: 'Live',
            createdAt: publishedAt,
            canonicalUrl: 'https://live.example/alice',
            url: 'https://replication.example/alice',
            ...fields,
          }),
        ),
      )
      expect(
        validateExternalEmbedRecord({
          ref,
          url,
          state,
          safeDomains: safeDomains ?? [
            'live.example',
            'live.example.evil',
            'other.example',
            'replication.example',
          ],
        }),
      ).toBe(expected)
    })
  })
})
