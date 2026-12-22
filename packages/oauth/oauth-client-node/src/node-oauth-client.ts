import { createHash, randomBytes } from 'node:crypto'
import { JoseKey } from '@atproto/jwk-jose'
import {
  type HandleResolver,
  OAuthClient,
  type OAuthClientFetchMetadataOptions,
  type OAuthClientOptions,
  type RuntimeImplementation,
  type RuntimeLock,
} from '@atproto/oauth-client'
import type { OAuthResponseMode } from '@atproto/oauth-types'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import {
  AtprotoHandleResolverNode,
  type AtprotoHandleResolverNodeOptions,
} from '@atproto-labs/handle-resolver-node'
import {
  type NodeSavedSessionStore,
  type NodeSavedStateStore,
  toDpopKeyStore,
} from './node-dpop-store.js'
import type { Override } from './util.js'

export type * from './node-dpop-store.js'
export type { OAuthClientOptions, OAuthResponseMode, RuntimeLock }

export type NodeOAuthClientOptions = Override<
  OAuthClientOptions,
  {
    responseMode?: Exclude<OAuthResponseMode, 'fragment'>

    stateStore: NodeSavedStateStore
    sessionStore: NodeSavedSessionStore

    /**
     * Used to build a {@link NodeOAuthClientOptions.handleResolver} if none is
     * provided.
     */
    fallbackNameservers?: AtprotoHandleResolverNodeOptions['fallbackNameservers']

    handleResolver?: HandleResolver | string | URL

    /**
     * Used to build a {@link NodeOAuthClientOptions.runtimeImplementation} if
     * none is provided. Pass in `requestLocalLock` from `@atproto/oauth-client`
     * to mute warning.
     */
    requestLock?: RuntimeLock

    runtimeImplementation?: RuntimeImplementation
  }
>

export type NodeOAuthClientFromMetadataOptions =
  OAuthClientFetchMetadataOptions &
    Omit<NodeOAuthClientOptions, 'clientMetadata'>

export class NodeOAuthClient extends OAuthClient implements AsyncDisposable {
  // @TODO Replace with AsyncDisposableStack when widely available
  readonly #destructors: Array<() => Promise<void>> = []

  constructor({
    requestLock = undefined,
    fallbackNameservers = undefined,

    fetch,
    safeFetch: safeFetchInput = undefined,
    responseMode = 'query',

    stateStore,
    sessionStore,

    handleResolver: handleResolverInput = undefined,

    runtimeImplementation = {
      requestLock,
      createKey: (algs) => JoseKey.generate(algs),
      getRandomValues: randomBytes,
      digest: (bytes, algorithm) =>
        createHash(algorithm.name).update(bytes).digest(),
    },

    ...options
  }: NodeOAuthClientOptions) {
    if (!runtimeImplementation.requestLock) {
      // Ok if only one instance of the client is running at a time.
      console.warn('No lock mechanism provided. Credentials might get revoked.')
    }

    // SSRF protection only: the authenticated requests sent to a PDS may be
    // redirected, run long, or return large bodies, and a PDS may listen on
    // any port. With `allowHttp` (for development), not even that, so that
    // local services (e.g. a PDS on http://localhost) can be reached.
    const safeFetchLocal = safeFetchInput
      ? undefined
      : createSafeFetch({
          fetch,
          ssrfProtection: !options.allowHttp,
          allowImplicitRedirect: true,
          allowCustomPort: true,
          responseMaxSize: Infinity,
          timeout: Infinity,
          headersDeadline: false,
          maxInformationalResponses: false,
          minTransferRate: false,
        })

    const safeFetch = safeFetchInput ?? safeFetchLocal!

    const handleResolverLocal = handleResolverInput
      ? undefined
      : new AtprotoHandleResolverNode({
          fetch,
          safeFetch,
          fallbackNameservers,
        })

    const handleResolver = handleResolverInput ?? handleResolverLocal!

    super({
      ...options,

      fetch,
      safeFetch,
      responseMode,
      handleResolver,
      runtimeImplementation,

      stateStore: toDpopKeyStore(stateStore),
      sessionStore: toDpopKeyStore(sessionStore),
    })

    // Destroy the resources we own
    this.#destructors.push(async () => safeFetchLocal?.destroy())
    this.#destructors.push(async () =>
      handleResolverLocal?.[Symbol.asyncDispose](),
    )
  }

  async [Symbol.asyncDispose]() {
    const errors: unknown[] = []
    while (this.#destructors.length > 0) {
      const destructor = this.#destructors.pop()!
      try {
        await destructor()
      } catch (err) {
        errors.push(err)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'One or more destructors failed')
    }
  }
}
