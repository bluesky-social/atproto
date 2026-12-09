import type { IncomingMessage } from 'node:http'
import type { DiagLogger } from '@opentelemetry/api'

// @NOTE The parts of "@atproto/xrpc-server" the instrumentation uses, typed
// loosely: it is not imported, and any supported version has them.

export type OutputGuard = (output: unknown) => boolean

export type OutputGuards = {
  isHandlerSuccess: OutputGuard
  isHandlerPipeThroughBuffer: OutputGuard
  isHandlerPipeThroughStream: OutputGuard
}

export type XrpcServerExports = Partial<OutputGuards> & {
  Server?: { prototype: XrpcServerPrototype }
}

export type XrpcServerPrototype = {
  createHandlerInternal: CreateHandlerInternal
}

export type CreateHandlerInternal = (
  this: unknown,
  ...args: unknown[]
) => unknown

export type InputVerifier = (
  req: IncomingMessage,
  res: unknown,
) => Promise<unknown>

export type Handler = (ctx: { req: IncomingMessage }) => unknown

/** What undici publishes on its "undici:request:*" diagnostics channels */
export type UndiciRequestMessage = { request: object }

/** What a module definition needs from the instrumentation using it */
export type ModuleShim = {
  wrap<T extends object, K extends keyof T>(
    target: T,
    name: K,
    wrapper: (original: T[K]) => T[K],
  ): void
  unwrap<T extends object>(target: T, name: keyof T): void
  diag: DiagLogger
}
