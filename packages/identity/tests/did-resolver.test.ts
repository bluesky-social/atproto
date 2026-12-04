import * as plc from '@did-plc/lib'
import getPort from 'get-port'
import { describe, expect } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import { type DidDocument, DidResolver } from '../src/index.js'
import { plcTest } from './_fixtures.js'
import { DidWebDb } from './web/db.js'
import { DidWebServer } from './web/server.js'

const handle = 'alice.test'
const pds = 'https://service.test'

// Filled by 'creates the did on did:web & did:plc', read by the tests after it
type CreatedDids = {
  signingKey: Secp256k1Keypair
  webDid: string
  plcDid: string
  didWebDoc: DidDocument
  didPlcDoc: DidDocument
}

const it = plcTest
  .extend('webServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const webDb = DidWebDb.memory()
    const webServer = await DidWebServer.create(webDb, await getPort())
    onCleanup(() => webServer[Symbol.asyncDispose]())
    return webServer
  })
  .extend(
    'resolver',
    { scope: 'file' },
    ({ plcUrl }) => new DidResolver({ plcUrl, fetch: globalThis.fetch }),
  )
  .extend('created', { scope: 'file' }, () => ({}) as CreatedDids)

describe('did resolver', () => {
  it('creates the did on did:web & did:plc', async ({
    plcUrl,
    webServer,
    created,
  }) => {
    const signingKey = await Secp256k1Keypair.create()
    const rotationKey = await Secp256k1Keypair.create()
    const client = new plc.Client(plcUrl)
    const plcDid = await client.createDid({
      signingKey: signingKey.did(),
      handle,
      pds,
      rotationKeys: [rotationKey.did()],
      signer: rotationKey,
    })
    const didPlcDoc = await client.getDocument(plcDid)
    const domain = encodeURIComponent(`localhost:${webServer.port}`)
    const webDid = `did:web:${domain}`
    const didWebDoc = {
      ...didPlcDoc,
      id: webDid,
    }

    await webServer.put(didWebDoc)
    Object.assign(created, {
      signingKey,
      webDid,
      plcDid,
      didWebDoc,
      didPlcDoc,
    } satisfies CreatedDids)
  })

  it('resolve valid did:web', async ({
    resolver,
    created: { webDid, didWebDoc },
  }) => {
    const didRes = await resolver.ensureResolve(webDid)
    expect(didRes).toEqual(didWebDoc)
  })

  it('resolve valid atpData from did:web', async ({
    resolver,
    created: { webDid, signingKey },
  }) => {
    const atpData = await resolver.resolveAtprotoData(webDid)
    expect(atpData.did).toEqual(webDid)
    expect(atpData.handle).toEqual(handle)
    expect(atpData.pds).toEqual(pds)
    expect(atpData.signingKey).toEqual(signingKey.did())
    expect(atpData.handle).toEqual(handle)
  })

  it('throws on malformed did:webs', async ({ resolver }) => {
    await expect(resolver.ensureResolve(`did:web:asdf`)).rejects.toThrow()
    await expect(resolver.ensureResolve(`did:web:`)).rejects.toThrow()
    await expect(resolver.ensureResolve(``)).rejects.toThrow()
  })

  it('throws on did:web with path components', async ({ resolver }) => {
    await expect(
      resolver.ensureResolve(`did:web:example.com:u:bob`),
    ).rejects.toThrow()
  })

  it('resolve valid did:plc', async ({
    resolver,
    created: { plcDid, didPlcDoc },
  }) => {
    const didRes = await resolver.ensureResolve(plcDid)
    expect(didRes).toEqual(didPlcDoc)
  })

  it('resolve valid atpData from did:plc', async ({
    resolver,
    created: { plcDid, signingKey },
  }) => {
    const atpData = await resolver.resolveAtprotoData(plcDid)
    expect(atpData.did).toEqual(plcDid)
    expect(atpData.handle).toEqual(handle)
    expect(atpData.pds).toEqual(pds)
    expect(atpData.signingKey).toEqual(signingKey.did())
    expect(atpData.handle).toEqual(handle)
  })

  it('throws on malformed did:plc', async ({ resolver }) => {
    await expect(resolver.ensureResolve(`did:plc:asdf`)).rejects.toThrow()
    await expect(resolver.ensureResolve(`did:plc`)).rejects.toThrow()
  })
})
