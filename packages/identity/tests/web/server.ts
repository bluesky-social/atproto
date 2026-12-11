import { once } from 'node:events'
import type http from 'node:http'
import type { AddressInfo } from 'node:net'
import cors from 'cors'
import express, { Router, json } from 'express'
import type { DidDocument } from '../../src/index.js'
import type { DidWebDb } from './db.js'

const DOC_PATH = '/.well-known/did.json'

const routes = Router()

// Get DID Doc
routes.get('/*', async (req, res) => {
  const db = res.locals.db
  const got = await db.get(req.url)
  if (got === null) {
    return res.status(404).send('Not found')
  }
  res.type('application/did+ld+json')
  res.send(JSON.stringify(got))
})

// Write DID
routes.post('/', async (req, res) => {
  const { didDoc } = req.body
  if (!didDoc) {
    return res.status(400)
  }
  // @TODO add in some proof
  // @TODO validate didDoc body
  const db = res.locals.db
  const path = idToPath(didDoc.id)
  await db.put(path, didDoc)
  res.status(200).send()
})

const idToPath = (id: string): string => {
  const idp = id.split(':').slice(3)
  let path =
    idp.length > 0
      ? idp.map(decodeURIComponent).join('/') + '/did.json'
      : DOC_PATH

  if (!path.startsWith('/')) path = `/${path}`
  return path
}

export class DidWebServer implements AsyncDisposable {
  port: number
  private _db: DidWebDb
  _app: express.Application
  _httpServer: http.Server | null = null

  constructor(_app: express.Application, _db: DidWebDb, port: number) {
    this._app = _app
    this._db = _db
    this.port = port
  }

  /** Listens on `port`, or on one the OS picks. */
  static async create(db: DidWebDb, port = 0): Promise<DidWebServer> {
    const app = express()

    app.use(cors())
    app.use(json())
    app.use((_req, res, next) => {
      res.locals.db = db
      next()
    })
    app.use('/', routes)

    const server = new DidWebServer(app, db, port)
    server._httpServer = app.listen(port)
    await once(server._httpServer, 'listening')
    server.port = (server._httpServer.address() as AddressInfo).port
    return server
  }

  async getByPath(didPath?: string): Promise<DidDocument | null> {
    if (!didPath) return null
    return this._db.get(didPath)
  }

  async getById(did?: string): Promise<DidDocument | null> {
    if (!did) return null
    const path = idToPath(did)
    return this.getByPath(path)
  }

  async put(didDoc: DidDocument) {
    await this._db.put(idToPath(didDoc.id), didDoc)
  }

  async delete(didOrDoc: string | DidDocument) {
    const did = typeof didOrDoc === 'string' ? didOrDoc : didOrDoc.id
    const path = idToPath(did)
    await this._db.del(path)
  }

  async close(): Promise<void> {
    await this._httpServer?.[Symbol.asyncDispose]()
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close()
  }
}
