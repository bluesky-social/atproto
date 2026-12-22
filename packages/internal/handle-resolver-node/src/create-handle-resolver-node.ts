import {
  CachedHandleResolver,
  type HandleCache,
  type HandleCacheErrorHandler,
  type HandleResolver,
  type ResolveHandleOptions,
  type ResolvedHandle,
} from '@atproto-labs/handle-resolver'
import {
  AtprotoHandleResolverNode,
  type AtprotoHandleResolverNodeOptions,
} from './atproto-handle-resolver-node.js'

export type CreateHandleResolverNodeOptions =
  Partial<AtprotoHandleResolverNodeOptions> & {
    handleResolver?: HandleResolver
    handleCache?: HandleCache
    onHandleCacheError?: HandleCacheErrorHandler
  }

/**
 * Returns a cached handle resolver. The returned resolver should always be
 * disposed of.
 */
export function createHandleResolverNode(
  options: CreateHandleResolverNodeOptions,
): HandleResolver & AsyncDisposable {
  const { handleResolver, handleCache, onHandleCacheError } = options

  if (handleResolver instanceof CachedHandleResolver && !handleCache) {
    return new DisposableHandleResolver(handleResolver)
  }

  if (handleResolver) {
    const cachedResolver = new CachedHandleResolver(
      handleResolver,
      handleCache,
      onHandleCacheError,
    )
    return new DisposableHandleResolver(cachedResolver)
  }

  const resolver = new AtprotoHandleResolverNode(options)
  const cachedResolver = new CachedHandleResolver(
    resolver,
    handleCache,
    onHandleCacheError,
  )
  return new DisposableHandleResolver(cachedResolver, () => resolver.destroy())
}

class DisposableHandleResolver implements HandleResolver, AsyncDisposable {
  readonly #resolver: HandleResolver
  readonly #destroy?: () => void | PromiseLike<void>

  constructor(
    resolver: HandleResolver,
    destroy?: () => void | PromiseLike<void>,
  ) {
    this.#resolver = resolver
    this.#destroy = destroy
  }

  resolve(
    handle: string,
    options?: ResolveHandleOptions,
  ): Promise<ResolvedHandle> {
    return this.#resolver.resolve(handle, options)
  }

  async [Symbol.asyncDispose]() {
    return this.#destroy?.call(null)
  }
}
