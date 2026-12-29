import type { Agent, Main } from '@atproto/lex-client'
import type { Space } from '@atproto/lex-schema'
import type { SpaceRef, SpaceRefString } from '@atproto/syntax'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { getSafeFetch } from '@atproto-labs/fetch'
import { SpaceClient } from './space-client.js'
import type { BuildSpaceCredentialProviderOptions } from './space-credential-provider.js'
import { SpaceReader } from './space-reader.js'

export declare namespace Spaces {
  /**
   * The options shared by every space opened through a {@link Spaces}: the
   * fetch functions, DID resolution, and the providers of the app (not those of
   * a user, such as the delegation tokens of a reader).
   */
  export type Options = Omit<
    BuildSpaceCredentialProviderOptions,
    'delegationTokenProvider'
  >
}

/**
 * Opens and creates spaces with options set once, for an app or a service.
 * The spaces opened share one DID resolver, and so its cache.
 *
 * Each method takes the options of the {@link SpaceReader} or
 * {@link SpaceClient} method it calls, which override the shared ones.
 *
 * @example
 * ```typescript
 * // Once, at startup
 * const spaces = new Spaces({ safeFetch: createSafeFetch() })
 *
 * // Then, wherever a space is used
 * const space = spaces.openSpace(com.example.forum, spaceUri, {
 *   agent: client.agent,
 * })
 * ```
 */
export class Spaces {
  readonly #options: SpaceClient.Options

  /**
   * @throws {TypeError} without a `safeFetch` where one is required (outside
   * of browsers and React Native apps)
   */
  constructor(options: Spaces.Options = {}) {
    const safeFetch = getSafeFetch(options)
    const didResolver = createDidResolver({ ...options, safeFetch })
    this.#options = {
      ...options,
      safeFetch,
      didResolver,
      // Already cached by `didResolver`
      didCache: undefined,
      onDidCacheError: undefined,
    }
  }

  /** @see {@link SpaceReader.openSpace} */
  openReader<const S extends Space>(
    ns: Main<S>,
    space: SpaceRefString | SpaceRef | SpaceReader.AuthorityRef<S>,
    options?: SpaceReader.Options,
  ): SpaceReader<S> {
    return SpaceReader.openSpace(ns, space, { ...this.#options, ...options })
  }

  /** @see {@link SpaceClient.openSpace} */
  openSpace<const S extends Space>(
    ns: Main<S>,
    space: SpaceRefString | SpaceRef | SpaceReader.AuthorityRef<S>,
    options: SpaceClient.OpenSpaceOptions,
  ): SpaceClient<S> {
    return SpaceClient.openSpace(ns, space, { ...this.#options, ...options })
  }

  /** @see {@link SpaceClient.createSpace} */
  createSpace<const S extends Space>(
    agent: Agent,
    ns: Main<S>,
    input: SpaceClient.CreateSpaceInput<S>,
    options?: SpaceClient.CreateSpaceOptions,
  ): Promise<SpaceClient<S>> {
    return SpaceClient.createSpace(agent, ns, input, {
      ...this.#options,
      ...options,
    })
  }
}
