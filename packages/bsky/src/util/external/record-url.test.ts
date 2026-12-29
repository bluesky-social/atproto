import { describe, expect, it } from 'vitest'
import { type TypedLexMap, atUri } from '@atproto/lex'
import type { ExternalRecords } from '../../hydration/external.js'
import { HydrationMap } from '../../hydration/util.js'
import { app, place, site, social } from '../../lexicons/index.js'
import { buildExternalRecordUrl, getExternalRecordUrl } from './record-url.js'

describe(buildExternalRecordUrl, () => {
  it('builds Grain gallery URLs for did:plc and did:web owners', () => {
    expect(
      buildExternalRecordUrl(
        atUri('did:plc:alice', social.grain.gallery.$type, '3kabc'),
      ),
    ).toBe('https://grain.social/profile/did:plc:alice/gallery/3kabc')
    expect(
      buildExternalRecordUrl(
        atUri('did:web:example.com', social.grain.gallery.$type, 'other'),
      ),
    ).toBe('https://grain.social/profile/did:web:example.com/gallery/other')
  })

  it('returns undefined for unsupported collections', () => {
    expect(
      buildExternalRecordUrl(
        atUri('did:plc:alice', app.bsky.feed.post.$type, '3kabc'),
      ),
    ).toBeUndefined()
  })

  it('returns undefined for handle hosts and missing record keys', () => {
    expect(
      buildExternalRecordUrl(
        atUri('alice.test', social.grain.gallery.$type, '3kabc'),
      ),
    ).toBeUndefined()
    expect(
      buildExternalRecordUrl(
        `at://did:plc:alice/${social.grain.gallery.$type}` as ReturnType<
          typeof atUri
        >,
      ),
    ).toBeUndefined()
  })
})

describe(getExternalRecordUrl, () => {
  const publication = atUri(
    'did:plc:alice',
    site.standard.publication.$type,
    'p',
  )
  const document = atUri('did:plc:alice', site.standard.document.$type, 'd')
  const records = (url: string): ExternalRecords =>
    new HydrationMap([
      [
        publication,
        {
          record: site.standard.publication.$build({
            name: 'Publication',
            url: url as site.standard.publication.Main['url'],
          }) as TypedLexMap,
          cid: 'cid',
          indexedAt: new Date(0),
          sortedAt: new Date(0),
          takedownRef: undefined,
        },
      ],
    ])
  const article = (siteUri: string, path?: string) =>
    site.standard.document.$build({
      title: 'Article',
      site: siteUri as site.standard.document.Main['site'],
      path,
      publishedAt: '2026-01-01T00:00:00.000Z',
    })

  it('joins a document path to its publication URL with one slash', () => {
    expect(
      getExternalRecordUrl(
        document,
        article(publication, '/story'),
        records('https://Alice.example.com/blog/'),
      ),
    ).toBe('https://alice.example.com/blog/story')
    expect(
      getExternalRecordUrl(
        document,
        article(publication),
        records('https://alice.example.com/blog'),
      ),
    ).toBe('https://alice.example.com/blog')
  })

  it('joins a document path to a web site', () => {
    expect(
      getExternalRecordUrl(
        document,
        article('https://bob.example.com', 'story'),
        undefined,
      ),
    ).toBe('https://bob.example.com/story')
  })

  it('returns undefined without the publication or an HTTP(S) URL', () => {
    expect(
      getExternalRecordUrl(document, article(publication, '/story'), undefined),
    ).toBeUndefined()
    expect(
      getExternalRecordUrl(
        document,
        article(publication, '/story'),
        records('ftp://alice.example.com'),
      ),
    ).toBeUndefined()
  })

  it('uses publication, livestream, and gallery URLs', () => {
    expect(
      getExternalRecordUrl(
        publication,
        records('https://alice.example.com').get(publication)?.record,
        undefined,
      ),
    ).toBe('https://alice.example.com/')
    expect(
      getExternalRecordUrl(
        atUri('did:plc:alice', place.stream.livestream.$type, 's'),
        place.stream.livestream.$build({
          title: 'Stream',
          url: 'https://stream.example.com/alice',
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        undefined,
      ),
    ).toBe('https://stream.example.com/alice')
    const gallery = atUri('did:plc:alice', social.grain.gallery.$type, 'g')
    expect(
      getExternalRecordUrl(
        gallery,
        social.grain.gallery.$build({
          title: 'Gallery',
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        undefined,
      ),
    ).toBe(buildExternalRecordUrl(gallery))
  })

  it('returns undefined for unsupported records', () => {
    expect(
      getExternalRecordUrl(
        atUri('did:plc:alice', app.bsky.feed.post.$type, 'x'),
        app.bsky.feed.post.$build({
          text: '',
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        undefined,
      ),
    ).toBeUndefined()
  })
})
