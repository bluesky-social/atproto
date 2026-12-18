import events from 'node:events'
import type http from 'node:http'
import { expressConnectMiddleware } from '@connectrpc/connect-express'
import express from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { type Fetch, IdResolver, MemoryCache } from '@atproto/identity'
import type { Database, DatabaseSchema } from './db/index.js'
import createRoutes from './routes/index.js'

export type { DatabaseSchema }

export { BsyncSubscription } from './bsync-subscription.js'
export { LabelSubscription } from './label-subscription.js'
export { ModerationEventSubscription } from './moderation-event-subscription.js'
export { RepoSubscription } from './subscription.js'

export class DataPlaneServer {
  private terminator: HttpTerminator

  constructor(
    public server: http.Server,
    public idResolver: IdResolver,
  ) {
    this.terminator = createHttpTerminator({ server })
  }

  static async create(
    db: Database,
    port: number,
    plcUrl?: string,
    fetch?: Fetch,
  ) {
    const app = express()
    const didCache = new MemoryCache()
    const idResolver = new IdResolver({ plcUrl, didCache, fetch })
    const routes = createRoutes(db, idResolver)
    app.use(expressConnectMiddleware({ routes }))
    const server = app.listen(port)
    await events.once(server, 'listening')
    return new DataPlaneServer(server, idResolver)
  }

  async destroy() {
    await this.terminator.terminate()
  }

  async [Symbol.asyncDispose]() {
    await this.destroy()
  }
}
