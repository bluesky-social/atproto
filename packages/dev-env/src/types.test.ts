import { describe, expect, it } from 'vitest'
import type { OzoneConfig, PdsConfig, TestServerParams } from './types.js'

describe('TestServerParams', () => {
  it('takes no socket for the services a network binds', () => {
    const pds = {} as PdsConfig
    const ozone = {} as OzoneConfig

    // @ts-expect-error a network binds the sockets of its services itself
    const withPds: Partial<TestServerParams> = { pds }
    // @ts-expect-error a network binds the sockets of its services itself
    const withOzone: Partial<TestServerParams> = { ozone }

    expect([withPds, withOzone]).toHaveLength(2)
  })
})
