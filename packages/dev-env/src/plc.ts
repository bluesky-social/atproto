import events from 'node:events'
import type { AddressInfo } from 'node:net'
import {
  Client as PlcClient,
  type DocumentData,
  validateOperationLog,
} from '@did-plc/lib'
import * as plc from '@did-plc/server'
import express from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import type { PlcConfig } from './types.js'

export class TestPlc implements AsyncDisposable {
  constructor(
    public url: string,
    public port: number,
    public server: plc.PlcServer,
    private terminator: HttpTerminator,
  ) {}

  static async create(cfg: PlcConfig): Promise<TestPlc> {
    const db = plc.Database.mock()
    const server = plc.PlcServer.create({ db, ...cfg })

    // @NOTE The published @did-plc/server renders keys in the older per-curve
    // verification method formats, while plc.directory renders them as
    // Multikeys. DID documents are served here in the plc.directory format, and
    // everything else by the PLC server itself.
    const app = express()
    app.get('/:did', async (req, res, next) => {
      try {
        const doc = await getDidDoc(server, req.params.did)
        // Leave an unknown or tombstoned DID for the PLC server to answer.
        if (!doc) return next()
        // Allow any origin, as the PLC server does: browser apps resolve DIDs.
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.type('application/did+ld+json')
        res.send(JSON.stringify(doc))
      } catch (err) {
        next(err)
      }
    })
    app.use(server.app)

    // @NOTE On a port the OS picks unless one is given: the PLC needs no other
    // service, so the others can be configured with its URL once it listens.
    const httpServer = app.listen(cfg.port ?? 0)
    await events.once(httpServer, 'listening')
    const terminator = createHttpTerminator({ server: httpServer })
    const { port } = httpServer.address() as AddressInfo
    return new TestPlc(`http://localhost:${port}`, port, server, terminator)
  }

  get ctx(): plc.AppContext {
    return this.server.ctx
  }

  getClient(): PlcClient {
    return new PlcClient(this.url)
  }

  async close() {
    await this.terminator.terminate()
    await this.server.destroy()
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}

async function getDidDoc(server: plc.PlcServer, did: string) {
  const log = await server.ctx.db.opsForDid(did)
  if (log.length === 0) return null
  const data = await validateOperationLog(did, log)
  return data && formatDidDoc(data)
}

function formatDidDoc(data: DocumentData) {
  return {
    '@context': [
      'https://www.w3.org/ns/did/v1',
      'https://w3id.org/security/multikey/v1',
    ],
    id: data.did,
    alsoKnownAs: data.alsoKnownAs,
    verificationMethod: Object.entries(data.verificationMethods).map(
      ([id, didKey]) => ({
        id: `#${id}`,
        type: 'Multikey',
        controller: data.did,
        publicKeyMultibase: didKey.slice('did:key:'.length),
      }),
    ),
    service: Object.entries(data.services).map(([id, service]) => ({
      id: `#${id}`,
      type: service.type,
      serviceEndpoint: service.endpoint,
    })),
  }
}
