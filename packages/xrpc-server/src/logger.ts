import type { IncomingMessage } from 'node:http'
import { subsystemLogger } from '@atproto/common'

export const LOGGER_NAME = 'xrpc-server'

export type Logger = ReturnType<typeof subsystemLogger>
export const logger: Logger = subsystemLogger(LOGGER_NAME)

export function getLogger(req: IncomingMessage): Logger {
  // Use the request's logger (if available) to benefit from request context
  // (id, timing) and logging configuration (serialization, etc.).
  return isPinoHttpRequest(req)
    ? req.log
    : logger.child({
        method: req.method,
        url: req.url,
      })
}

export function isPinoHttpRequest(
  req: IncomingMessage,
): req is IncomingMessage & { log: Logger } {
  return 'log' in req && typeof (req as { log?: any }).log?.error === 'function'
}
