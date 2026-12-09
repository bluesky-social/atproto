import { isWrapped } from '@opentelemetry/instrumentation'
import { describe, expect, it } from 'vitest'
import { XrpcServerInstrumentation } from './xrpc-server-instrumentation.js'

// Shaped like the exports of "@atproto/xrpc-server"
function createModuleExports() {
  class Server {
    createHandlerInternal(
      _authVerifier: unknown,
      _paramsVerifier: unknown,
      _inputVerifier: unknown,
      _routeLimiter: unknown,
      _handler: unknown,
      _validateResOutput: unknown,
    ) {}
  }
  return {
    Server,
    isHandlerSuccess: () => false,
    isHandlerPipeThroughBuffer: () => false,
    isHandlerPipeThroughStream: () => false,
  }
}

function getModuleDefinition() {
  const instrumentation = new XrpcServerInstrumentation({ enabled: false })
  const [definition] = instrumentation.getModuleDefinitions()
  return definition
}

describe(XrpcServerInstrumentation, () => {
  it('wraps createHandlerInternal, and unwraps it', () => {
    const { patch, unpatch } = getModuleDefinition()
    const moduleExports = createModuleExports()
    const { prototype } = moduleExports.Server

    patch?.(moduleExports)
    expect(isWrapped(prototype.createHandlerInternal)).toBe(true)

    unpatch?.(moduleExports)
    expect(isWrapped(prototype.createHandlerInternal)).toBe(false)
  })

  it('leaves an unsupported version unpatched', () => {
    const { patch } = getModuleDefinition()
    const moduleExports = createModuleExports()
    const { prototype } = moduleExports.Server
    // An unexpected signature
    prototype.createHandlerInternal = function () {}

    patch?.(moduleExports)
    expect(isWrapped(prototype.createHandlerInternal)).toBe(false)
  })
})
