import { mkdirSync } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect } from 'vitest'
import { cidForLex } from '@atproto/lex-cbor'
import { tempDirTest } from './_fixtures.test.js'
import { writeJsonFile } from './fs.js'
import type { LexInstallerOptions } from './lex-installer.js'
import { LexInstaller } from './lex-installer.js'
import type { LexiconsManifestV2 } from './lexicons-manifest.js'
import type { LexiconResolver } from './resolvers.js'

/**
 * Test subclass exposing the protected working manifest so assertions can read
 * the installed roots and their resolutions without saving to disk.
 */
class TestInstaller extends LexInstaller {
  get resolutions() {
    return this.workingManifest.resolutions
  }
  get lexicons() {
    return this.workingManifest.lexicons
  }
  /**
   * Swap the network resolver for a stub, to drive the resolve() outcome. The
   * installer still disposes of the network resolver.
   */
  useResolver(stub: Pick<LexiconResolver, 'resolve'>) {
    const { resolver } = this
    const replacement: Pick<
      LexiconResolver,
      'resolve' | typeof Symbol.asyncDispose
    > = {
      resolve: (nsid) => stub.resolve(nsid),
      [Symbol.asyncDispose]: () => resolver[Symbol.asyncDispose](),
    }
    Object.assign(this, { resolver: replacement })
  }
}

/**
 * A minimal (ref-free) lexicon document. `description` lets callers mint
 * documents with distinct CIDs for the same NSID.
 */
function lexiconDoc(id: string, description = id) {
  return {
    lexicon: 1 as const,
    id,
    defs: { main: { type: 'procedure' as const, description } },
  }
}

/** Writes a minimal (ref-free) lexicon document at its NSID-derived path. */
async function writeLexicon(
  dir: string,
  id: string,
  declaredId = id,
  description = id,
): Promise<string> {
  const path = `${join(dir, ...id.split('.'))}.json`
  await writeJsonFile(path, lexiconDoc(declaredId, description))
  return path
}

const it = tempDirTest
  // Builds a `TestInstaller` installing to `out` and `lexicons.json` in `dir`
  .extend(
    'makeInstaller',
    ({ dir }) =>
      (
        manifest?: LexiconsManifestV2,
        overrides: Partial<LexInstallerOptions> = {},
      ) => {
        // Any directory referenced from "resolvers" needs to exist
        for (const resolver of manifest?.resolvers ?? []) {
          if (resolver.type === 'directory') {
            mkdirSync(join(dir, resolver.path), { recursive: true })
          }
        }

        return new TestInstaller(
          {
            lexicons: join(dir, 'out'),
            manifest: join(dir, 'lexicons.json'),
            ...overrides,
          },
          manifest,
        )
      },
  )
  // Lock `com.example.foo` to the CID of its default document, under a remote
  // at:// uri, wire a resolver that always throws (a transient outage), and
  // optionally write a committed copy whose `fileDescription` controls whether
  // its CID matches the lock.
  .extend(
    'makeFailingInstaller',
    ({ dir, makeInstaller }) =>
      async (fileDescription?: string) => {
        const lockedUri =
          'at://did:plc:z72i7hdynmk6r22z27h6tvur/com.atproto.lexicon.schema/com.example.foo'
        const cid = (await cidForLex(lexiconDoc('com.example.foo'))).toString()
        if (fileDescription !== undefined) {
          await writeLexicon(
            join(dir, 'out'),
            'com.example.foo',
            'com.example.foo',
            fileDescription,
          )
        }

        const installer = makeInstaller({
          version: 2,
          lexicons: ['com.example.foo'],
          resolutions: { 'com.example.foo': { cid, uri: lockedUri } },
        })
        installer.useResolver({
          resolve: async () => {
            throw new Error('network down')
          },
        })
        return { installer, cid }
      },
  )

describe('LexInstaller', () => {
  describe('requiresSave', () => {
    it('returns true when constructed without a baseline manifest', async ({
      makeInstaller,
    }) => {
      // A missing lockfile is drift to report, not an unchanged state.
      await using installer = makeInstaller()
      expect(installer.requiresSave()).toBe(true)
    })

    it('returns false after a no-op install when a baseline manifest was given', async ({
      makeInstaller,
    }) => {
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolutions: {},
      }
      await using installer = makeInstaller(manifest)
      await installer.install({ additions: [] })
      expect(installer.requiresSave()).toBe(false)
    })
  })

  describe('install from a directory resolver', () => {
    it('symlinks the source into the output tree and locks it with a relative file://', async ({
      dir,
      makeInstaller,
    }) => {
      await writeLexicon(join(dir, 'canonical'), 'com.example.foo')
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolvers: [{ type: 'directory', path: './canonical' }],
        resolutions: {},
      }

      await using installer = makeInstaller(manifest)
      await installer.install({ additions: ['com.example.foo'] })

      const dest = join(dir, 'out', 'com', 'example', 'foo.json')
      expect((await lstat(dest)).isSymbolicLink()).toBe(true)
      expect(installer.resolutions['com.example.foo']?.uri).toMatch(
        /^file:\/\/\.\.?\//,
      )
      expect(installer.lexicons).toContain('com.example.foo')
    })

    it('leaves the file in place when the source already lives at the output path', async ({
      dir,
      makeInstaller,
    }) => {
      // Resolver points at the output dir itself: dest === source, no symlink.
      const source = await writeLexicon(join(dir, 'out'), 'com.example.foo')
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolvers: [{ type: 'directory', path: './out' }],
        resolutions: {},
      }

      await using installer = makeInstaller(manifest)
      await installer.install({ additions: ['com.example.foo'] })

      expect((await lstat(source)).isSymbolicLink()).toBe(false)
    })

    it('consults resolvers in priority order (first match wins)', async ({
      dir,
      makeInstaller,
    }) => {
      await writeLexicon(join(dir, 'a'), 'com.example.foo')
      await writeLexicon(join(dir, 'b'), 'com.example.foo')
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolvers: [
          { type: 'directory', path: './a' },
          { type: 'directory', path: './b' },
        ],
        resolutions: {},
      }

      await using installer = makeInstaller(manifest)
      await installer.install({ additions: ['com.example.foo'] })

      // The higher-priority './a' resolver answered, not './b'.
      expect(installer.resolutions['com.example.foo']?.uri).toContain('/a/')
    })

    it('installs the collections of a space as its dependencies', async ({
      dir,
      makeInstaller,
    }) => {
      const canonical = join(dir, 'canonical')
      await writeJsonFile(join(canonical, 'com', 'example', 'group.json'), {
        lexicon: 1,
        id: 'com.example.group',
        defs: {
          main: {
            type: 'space',
            key: 'any',
            collections: ['com.example.post'],
          },
        },
      })
      await writeJsonFile(join(canonical, 'com', 'example', 'post.json'), {
        lexicon: 1,
        id: 'com.example.post',
        defs: {
          main: {
            type: 'record',
            key: 'tid',
            record: { type: 'object', properties: {} },
          },
        },
      })
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolvers: [{ type: 'directory', path: './canonical' }],
        resolutions: {},
      }

      await using installer = makeInstaller(manifest)
      await installer.install({ additions: ['com.example.group'] })

      expect(installer.resolutions['com.example.post']).toBeDefined()
    })
  })

  describe('install from an existing lock (file reuse)', () => {
    it('resolves a locked relative file:// source against the manifest directory', async ({
      dir,
      makeInstaller,
    }) => {
      // Source lives at <dir>/vendored/com/example/foo.json; the manifest file is
      // <dir>/lexicons.json, so the lock records it relative to <dir>.
      const source = await writeLexicon(
        join(dir, 'vendored'),
        'com.example.foo',
      )
      const cid = (await cidForLex(lexiconDoc('com.example.foo'))).toString()

      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: ['com.example.foo'],
        // A directory resolver pointing at a non-existent dir: it never answers,
        // so a successful install can only come from reusing the locked file.
        // Resolving that file against the manifest *file* path (the old bug)
        // would produce a dangling symlink and fall through to this resolver.
        resolvers: [{ type: 'directory', path: './empty' }],
        resolutions: {
          'com.example.foo': {
            cid,
            uri: 'file://./vendored/com/example/foo.json',
          },
        },
      }

      await using installer = makeInstaller(manifest)
      await installer.install()

      const dest = join(dir, 'out', 'com', 'example', 'foo.json')
      expect((await lstat(dest)).isSymbolicLink()).toBe(true)
      // The symlink resolves to the real source content (not a dangling link).
      expect(await readFile(dest, 'utf8')).toBe(await readFile(source, 'utf8'))
      // The relative lock is preserved verbatim.
      expect(installer.resolutions['com.example.foo']?.uri).toBe(
        'file://./vendored/com/example/foo.json',
      )
    })

    it('preserves a relative file:// lock across a re-install from a foreign cwd', async ({
      dir,
      makeInstaller,
    }) => {
      // The temp manifest dir is never the process cwd, so re-normalizing the
      // already-relative lock against cwd (the old bug) would corrupt it.
      await writeLexicon(join(dir, 'canonical'), 'com.example.foo')
      const manifest: LexiconsManifestV2 = {
        version: 2,
        lexicons: [],
        resolvers: [{ type: 'directory', path: './canonical' }],
        resolutions: {},
      }

      // First install locks a relative file:// uri.
      const first = makeInstaller(manifest)
      await first.install({ additions: ['com.example.foo'] })
      const lockedUri = first.resolutions['com.example.foo']?.uri
      expect(lockedUri).toMatch(/^file:\/\/\.\.?\//)

      // Re-install from that lock: the reuse path must round-trip it exactly.
      const second = makeInstaller({
        version: 2,
        lexicons: ['com.example.foo'],
        resolvers: [{ type: 'directory', path: './canonical' }],
        resolutions: {
          'com.example.foo': first.resolutions['com.example.foo']!,
        },
      })
      await second.install()
      expect(second.resolutions['com.example.foo']?.uri).toBe(lockedUri)
    })
  })

  describe('re-resolution of a locked lexicon whose file is missing', () => {
    // Locked under an at:// uri (no local file on disk), so install must
    // re-resolve. Re-resolution must not silently accept different content.
    const lockedUri =
      'at://did:plc:z72i7hdynmk6r22z27h6tvur/com.atproto.lexicon.schema/com.example.foo'

    it('accepts re-resolved content whose CID matches the lock', async ({
      dir,
      makeInstaller,
    }) => {
      const cid = (
        await cidForLex(lexiconDoc('com.example.foo', 'stable'))
      ).toString()
      await writeLexicon(
        join(dir, 'src'),
        'com.example.foo',
        undefined,
        'stable',
      )

      await using installer = makeInstaller({
        version: 2,
        lexicons: ['com.example.foo'],
        resolvers: [{ type: 'directory', path: './src' }],
        resolutions: { 'com.example.foo': { cid, uri: lockedUri } },
      })

      await installer.install()
      expect(installer.resolutions['com.example.foo']?.cid).toBe(cid)
    })
  })

  describe('resolver failure, in update mode', () => {
    // A lexicon previously locked to a remote at:// source. In update mode
    // (forceResolve) the resolver is always consulted; when it fails, the
    // install aborts loudly rather than silently relocking to the committed
    // on-disk copy — even when that copy's CID matches the lock. The fallback to
    // a committed file only applies outside update mode.

    it('rethrows even when the committed file CID matches the lock', async ({
      makeFailingInstaller,
    }) => {
      // Transient resolve failure during `pnpm lex:update`: even though the
      // on-disk copy is exactly the locked version (default description ⇒ CID
      // matches), update mode never falls back — it aborts loudly rather than
      // risk locking to a stale committed copy.
      const { installer } = await makeFailingInstaller('com.example.foo')
      await using _installer = installer

      await expect(installer.install({ update: () => true })).rejects.toThrow(
        /Failed to resolve lexicon for NSID: com\.example\.foo/,
      )
    })

    it('rethrows when resolve fails and the committed file CID does not match the lock', async ({
      makeFailingInstaller,
    }) => {
      // The on-disk copy diverges from the locked CID (hand-edited or stale), so
      // the fallback must refuse it and fail loudly rather than lock mismatched
      // content.
      const { installer } = await makeFailingInstaller('diverged')
      await using _installer = installer

      await expect(installer.install({ update: () => true })).rejects.toThrow(
        /Failed to resolve lexicon for NSID: com\.example\.foo/,
      )
    })

    it('rethrows when resolve fails and no committed file exists', async ({
      makeFailingInstaller,
    }) => {
      // Nothing on disk to fall back to ⇒ loud failure.
      const { installer } = await makeFailingInstaller()
      await using _installer = installer

      await expect(installer.install({ update: () => true })).rejects.toThrow(
        /Failed to resolve lexicon for NSID: com\.example\.foo/,
      )
    })
  })
})
