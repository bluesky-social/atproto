import { join } from 'node:path'
import { describe, expect, vi } from 'vitest'
import { NSID } from '@atproto/syntax'
import type { Fetch } from '@atproto-labs/fetch-node'
import { tempDirTest } from './_fixtures.test.js'
import { writeJsonFile } from './fs.js'
import { readLexiconDocument } from './lexicon-document.js'
import type { CreateResolversOptions } from './resolvers.js'
import {
  DirectoryResolver,
  FilteredResolver,
  HttpResolver,
  LexiconResolver,
} from './resolvers.js'

const it = tempDirTest

/** A minimal (ref-free) lexicon document for the given NSID. */
function lexiconDoc(id: string) {
  return {
    lexicon: 1,
    id,
    defs: { main: { type: 'procedure', description: id } },
  }
}

/** Writes a minimal (ref-free) lexicon document at its NSID-derived path. */
async function writeLexicon(
  dir: string,
  id: string,
  declaredId = id,
): Promise<string> {
  const path = `${join(dir, ...id.split('.'))}.json`
  await writeJsonFile(path, {
    lexicon: 1,
    id: declaredId,
    defs: { main: { type: 'procedure', description: id } },
  })
  return path
}

describe('readLexiconDocument', () => {
  it('reads and parses a lexicon document', async ({ dir }) => {
    const path = await writeLexicon(dir, 'com.example.foo')
    const lexicon = await readLexiconDocument(path)

    expect(lexicon?.id).toBe('com.example.foo')
  })

  it('returns null on a missing file (ENOENT)', async ({ dir }) => {
    expect(
      await readLexiconDocument(join(dir, 'does-not-exist.json')),
    ).toBeNull()
  })
})

describe('DirectoryResolver', () => {
  it('resolves an NSID from its directory layout', async ({ dir }) => {
    await writeLexicon(dir, 'com.example.foo')
    const resolver = new DirectoryResolver(dir)

    const resolved = await resolver.resolve(NSID.from('com.example.foo'))
    expect(resolved?.lexicon.id).toBe('com.example.foo')
    expect(String(resolved?.uri).startsWith('file://')).toBe(true)
  })

  it('returns null on a miss (ENOENT)', async ({ dir }) => {
    const resolver = new DirectoryResolver(dir)
    expect(await resolver.resolve(NSID.from('com.example.missing'))).toBeNull()
  })

  it('returns the file content as-is; id validation happens at install time', async ({
    dir,
  }) => {
    // The resolver maps NSID → path and returns whatever document lives there.
    // The expected-vs-declared id check is enforced downstream (addDocument).
    await writeLexicon(dir, 'com.example.bar', 'com.example.other')
    const resolver = new DirectoryResolver(dir)
    const resolved = await resolver.resolve(NSID.from('com.example.bar'))
    expect(resolved?.lexicon.id).toBe('com.example.other')
  })

  it('honors an include filter (via FilteredResolver)', async ({ dir }) => {
    await writeLexicon(dir, 'com.example.foo')
    await writeLexicon(dir, 'com.example.bar')
    const resolver = FilteredResolver.for(new DirectoryResolver(dir), {
      include: ['com.example.foo'],
    })

    expect(await resolver.resolve(NSID.from('com.example.foo'))).not.toBeNull()
    // Present on disk, but excluded by the filter.
    expect(await resolver.resolve(NSID.from('com.example.bar'))).toBeNull()
  })

  it('honors an exclude filter (via FilteredResolver)', async ({ dir }) => {
    await writeLexicon(dir, 'com.example.bar')
    const resolver = FilteredResolver.for(new DirectoryResolver(dir), {
      exclude: ['com.example.bar'],
    })
    expect(await resolver.resolve(NSID.from('com.example.bar'))).toBeNull()
  })

  it('returns the bare resolver when no include/exclude is given', ({
    dir,
  }) => {
    const inner = new DirectoryResolver(dir)
    expect(FilteredResolver.for(inner)).toBe(inner)
  })
})

describe('HttpResolver', () => {
  it('fetches <base>/<segments>.json and returns the url as uri', async () => {
    const fetch = vi.fn<Fetch>(async () =>
      Response.json(lexiconDoc('app.bsky.unspecced.defs')),
    )
    const resolver = new HttpResolver('https://example.com/lexicons/', {
      safeFetch: fetch,
    })

    const resolved = await resolver.resolve(
      NSID.from('app.bsky.unspecced.defs'),
    )
    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/lexicons/app/bsky/unspecced/defs.json',
      { redirect: 'error' },
    )
    expect(resolved?.lexicon.id).toBe('app.bsky.unspecced.defs')
    expect(resolved?.uri).toBe(
      'https://example.com/lexicons/app/bsky/unspecced/defs.json',
    )
  })

  it('tolerates a base without a trailing slash', async () => {
    const fetch = vi.fn<Fetch>(async () =>
      Response.json(lexiconDoc('com.example.foo')),
    )
    const resolver = new HttpResolver('https://example.com/lexicons', {
      safeFetch: fetch,
    })

    await resolver.resolve(NSID.from('com.example.foo'))
    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/lexicons/com/example/foo.json',
      { redirect: 'error' },
    )
  })

  it('returns null on a 404 (falls through to the next resolver)', async () => {
    const fetch = vi.fn<Fetch>(async () => new Response(null, { status: 404 }))
    const resolver = new HttpResolver('https://example.com/', {
      safeFetch: fetch,
    })

    expect(await resolver.resolve(NSID.from('com.example.foo'))).toBeNull()
  })

  it('requires a safeFetch outside of a browser', () => {
    expect(
      () =>
        new HttpResolver('https://example.com/', { fetch: globalThis.fetch }),
    ).toThrow(TypeError)
  })

  it('throws on a non-404 error status', async () => {
    const fetch = vi.fn<Fetch>(
      async () => new Response('oops', { status: 500 }),
    )
    const resolver = new HttpResolver('https://example.com/', {
      safeFetch: fetch,
    })

    await expect(
      resolver.resolve(NSID.from('com.example.foo')),
    ).rejects.toThrow(/HTTP 500/)
  })
})

describe(LexiconResolver, () => {
  function options(dir: string): CreateResolversOptions {
    return { manifest: join(dir, 'lexicons.json') }
  }

  it('builds a directory resolver whose path is relative to the manifest dir', async ({
    dir,
  }) => {
    await writeLexicon(join(dir, 'nested'), 'com.example.foo')

    await using resolver = new LexiconResolver(options(dir), [
      { type: 'directory', path: './nested' },
    ])

    const resolved = await resolver.resolve(NSID.from('com.example.foo'))
    expect(resolved?.lexicon.id).toBe('com.example.foo')
  })

  it('builds an http resolver that sends its requests with safeFetch', async ({
    dir,
  }) => {
    const fetch = vi.fn<Fetch>(async () => new Response(null, { status: 500 }))
    const safeFetch = vi.fn<Fetch>(async () =>
      Response.json(lexiconDoc('app.bsky.internal.foo')),
    )

    await using resolver = new LexiconResolver(
      { ...options(dir), fetch, safeFetch },
      [
        {
          type: 'http',
          base: 'https://example.com/lexicons/',
          include: ['app.bsky.internal.*'],
        },
      ],
    )

    const resolved = await resolver.resolve(NSID.from('app.bsky.internal.foo'))
    expect(resolved?.lexicon.id).toBe('app.bsky.internal.foo')
    expect(safeFetch).toHaveBeenCalledWith(
      'https://example.com/lexicons/app/bsky/internal/foo.json',
      { redirect: 'error' },
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses an http resolver base on a private address by default', async ({
    dir,
  }) => {
    // The global fetch: the url policy of the safe fetch it creates is applied
    // by its dispatcher, which a stubbed fetch would not use.
    await using resolver = new LexiconResolver(options(dir), [
      { type: 'http', base: 'https://127.0.0.1/lexicons/' },
    ])

    // Refused by the url policy, before any connection.
    await expect(
      resolver.resolve(NSID.from('com.example.foo')),
    ).rejects.toSatisfy((err) => {
      expect(errorMessages(err)).toContain(
        'Blocked by url policy (https://127.0.0.1): Invalid hostname',
      )
      return true
    })
  })

  it('does not dispose of the safeFetch it is given', async ({ dir }) => {
    const dispose = vi.fn(async () => {})
    const safeFetch = Object.assign(
      vi.fn<Fetch>(async () => new Response(null, { status: 404 })),
      { [Symbol.asyncDispose]: dispose },
    )

    const resolver = new LexiconResolver({ ...options(dir), safeFetch }, [])
    await resolver[Symbol.asyncDispose]()

    expect(dispose).not.toHaveBeenCalled()
  })

  it('throws on an unsupported resolver type', ({ dir }) => {
    expect(
      () => new LexiconResolver(options(dir), [{ type: 'bogus' } as never]),
    ).toThrow(/Unsupported lexicon resolver type: bogus/)
  })
})

/** The messages of `err` and of every error in its cause chain. */
function errorMessages(err: unknown): string[] {
  const messages: string[] = []
  for (let e = err; e instanceof Error; e = e.cause) messages.push(e.message)
  return messages
}
