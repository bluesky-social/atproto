import { Database as DidPlcDb, PlcServer } from '@did-plc/server'
import getPort from 'get-port'
import { test } from 'vitest'

export const plcTest = test
  .extend('plcServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plcDB = DidPlcDb.mock()
    const plcPort = await getPort()
    const plcServer = PlcServer.create({ db: plcDB, port: plcPort })
    await plcServer.start()
    onCleanup(() => plcServer.destroy())
    return plcServer
  })
  .extend('plcUrl', { scope: 'file' }, async ({ plcServer }) => {
    return `http://localhost:${plcServer.ctx.port}`
  })
