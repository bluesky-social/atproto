import { hasSubscribers, tracingChannel } from 'node:diagnostics_channel'
import { describe, expect, it } from 'vitest'
import { XRPC_REQUEST_CHANNEL, XRPC_STEP_CHANNELS } from '@atproto/xrpc-server'
import { XrpcServerInstrumentation } from './xrpc-server-instrumentation.js'

describe(XrpcServerInstrumentation, () => {
  it('patches no module', () => {
    const instrumentation = new XrpcServerInstrumentation({ enabled: false })
    expect(instrumentation.getModuleDefinitions()).toEqual([])
  })

  it('subscribes to the channels @atproto/xrpc-server publishes on while enabled', () => {
    const subscribed = () => [
      hasSubscribers(XRPC_REQUEST_CHANNEL),
      ...Object.values(XRPC_STEP_CHANNELS).map(
        (name) => tracingChannel(name).hasSubscribers,
      ),
    ]

    const instrumentation = new XrpcServerInstrumentation({ enabled: false })
    expect(subscribed()).toEqual([false, false, false, false, false])

    instrumentation.enable()
    expect(subscribed()).toEqual([true, true, true, true, true])

    instrumentation.disable()
    expect(subscribed()).toEqual([false, false, false, false, false])
  })
})
