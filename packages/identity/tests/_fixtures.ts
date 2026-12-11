import type { AddressInfo } from 'node:net'
import { Database as DidPlcDb, PlcServer } from '@did-plc/server'
import { test } from 'vitest'

export const plcTest = test
  .extend('plcServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plcDB = DidPlcDb.mock()
    // A port the OS picks
    const plcServer = PlcServer.create({ db: plcDB, port: 0 })
    await plcServer.start()
    onCleanup(() => plcServer.destroy())
    return plcServer
  })
  .extend('plcUrl', { scope: 'file' }, async ({ plcServer }) => {
    const { port } = plcServer.server?.address() as AddressInfo
    return `http://localhost:${port}`
  })
