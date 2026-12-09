// @NOTE Loaded by ./telemetry.ts, before the PDS: this module must not import
// any of the PDS's own modules (or anything they instrument), except as types.

import { context } from '@opentelemetry/api'
import {
  InstrumentationBase,
  type InstrumentationConfig,
  type InstrumentationModuleDefinition,
  isWrapped,
} from '@opentelemetry/instrumentation'
import type { Request } from 'express'
import {
  createFileModuleDefinition,
  markXrpcForwarded,
  startXrpcUpstreamCall,
  suppressXrpcUpstreamTracking,
} from '@atproto-labs/opentelemetry-node'
import type * as Background from './background.js'
import type * as Pipethrough from './pipethrough.js'
import type * as ProxyLimiter from './proxy-limiter.js'

type PipethroughExports = typeof Pipethrough
type BackgroundExports = typeof Background
type ProxyLimiterExports = typeof ProxyLimiter

/**
 * Fills in the XRPC server metrics (see `XrpcMetricsOptions` in
 * `@atproto-labs/opentelemetry-node`) with what only the PDS knows:
 * - requests its method handlers forward to another service (through
 *   `pipethrough()`, or `parseProxyInfo()` for createReport) are
 *   `xrpc.mode="forward"`;
 * - background tasks don't count as upstream calls of the request that queued
 *   them, since it doesn't wait for them;
 * - waiting for the AppView proxy limiter counts as waiting for upstream.
 *
 * @note Proxied requests (`xrpc.mode="proxy"`) need nothing from here: they
 * are recognized by their route.
 */
export class PdsInstrumentation extends InstrumentationBase {
  constructor(config: InstrumentationConfig = {}) {
    super('@atproto/pds/instrumentation', '1.0.0', config)
  }

  protected init(): InstrumentationModuleDefinition[] {
    return [
      createFileModuleDefinition<PipethroughExports>(
        new URL('./pipethrough.js', import.meta.url),
        (moduleExports) => {
          // @NOTE The PDS's own calls between these functions (e.g. from
          // proxyHandler) don't go through the exports, so are not wrapped.
          this.wrapOnce(moduleExports, 'pipethrough', markForwarded)
          this.wrapOnce(moduleExports, 'parseProxyInfo', markForwarded)
          return moduleExports
        },
        (moduleExports) => {
          if (moduleExports) {
            this._massUnwrap([moduleExports], ['pipethrough', 'parseProxyInfo'])
          }
        },
      ),
      createFileModuleDefinition<BackgroundExports>(
        new URL('./background.js', import.meta.url),
        (moduleExports) => {
          this.wrapOnce(
            moduleExports.BackgroundQueue.prototype,
            'add',
            runTasksUntracked,
          )
          return moduleExports
        },
        (moduleExports) => {
          if (moduleExports) {
            this._unwrap(moduleExports.BackgroundQueue.prototype, 'add')
          }
        },
      ),
      createFileModuleDefinition<ProxyLimiterExports>(
        new URL('./proxy-limiter.js', import.meta.url),
        (moduleExports) => {
          this.wrapOnce(
            moduleExports.ProxyLimiter.prototype,
            'acquire',
            trackAsUpstream,
          )
          return moduleExports
        },
        (moduleExports) => {
          if (moduleExports) {
            this._unwrap(moduleExports.ProxyLimiter.prototype, 'acquire')
          }
        },
      ),
    ]
  }

  private wrapOnce<T extends object, K extends keyof T>(
    target: T,
    name: K,
    wrapper: (original: T[K]) => T[K],
  ) {
    if (typeof target[name] !== 'function') {
      this._diag.warn(`Cannot instrument ${String(name)}: not a function`)
    } else if (!isWrapped(target[name])) {
      this._wrap(target, name, wrapper)
    }
  }
}

/** Wraps a function whose second argument is the request it forwards. */
export function markForwarded<F extends (...args: any[]) => any>(
  original: F,
): F {
  return function (this: unknown, ...args: Parameters<F>) {
    const req = args[1] as Request | undefined
    if (req) markXrpcForwarded(req)
    return original.apply(this, args)
  } as F
}

/**
 * Wraps `BackgroundQueue.add()` so that the tasks it queues run in a context
 * where upstream calls are not attributed to the request that queued them
 * (e.g. the blob deletions of a deleteRecord).
 */
export function runTasksUntracked(
  original: Background.BackgroundQueue['add'],
): Background.BackgroundQueue['add'] {
  return function (this: Background.BackgroundQueue, task) {
    return original.call(this, (...args) =>
      context.with(
        suppressXrpcUpstreamTracking(context.active()),
        task,
        undefined,
        ...args,
      ),
    )
  }
}

/** Wraps `ProxyLimiter.acquire()` so that its wait counts as upstream time. */
export function trackAsUpstream(
  original: ProxyLimiter.ProxyLimiter['acquire'],
): ProxyLimiter.ProxyLimiter['acquire'] {
  return function (this: ProxyLimiter.ProxyLimiter) {
    const end = startXrpcUpstreamCall()
    const promise = original.call(this)
    if (end) {
      promise.then(
        () => end(),
        () => end(),
      )
    }
    return promise
  }
}
