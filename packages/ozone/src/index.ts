import events from 'node:events'
import type http from 'node:http'
import type { AddressInfo, Server as NetServer } from 'node:net'
import compression from 'compression'
import cors from 'cors'
import express from 'express'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import * as prometheus from 'prom-client'
import { DAY, SECOND } from '@atproto/common'
import {
  type DidString,
  Procedure,
  Query,
  Subscription,
  walk,
} from '@atproto/lex-schema'
import { createServer, extractUrlNsid } from '@atproto/xrpc-server'
import API, { health, wellKnown } from './api/index.js'
import type { OzoneConfig, OzoneSecrets } from './config/index.js'
import { AppContext, type AppContextOptions } from './context.js'
import type { Member } from './db/schema/member.js'
import * as error from './error.js'
import * as lexicons from './lexicons/index.js'
import { tools } from './lexicons/index.js'
import { dbLogger, loggerMiddleware } from './logger.js'

export * from './config/index.js'
export { AppContext } from './context.js'
export { EventPusher, EventReverser, OzoneDaemon } from './daemon/index.js'
export { Database } from './db/index.js'
export {
  type ImageInvalidator,
  type RenditionCacheConfig,
  type RenditionCacheController,
  RenditionCacheInvalidator,
} from './image-invalidator.js'
export { VideoInvalidator } from './video-invalidator.js'
export { httpLogger } from './logger.js'

const KNOWN_METHODS = new Set<string>(
  walk(lexicons)
    .filter(
      (s) =>
        s instanceof Procedure ||
        s instanceof Query ||
        s instanceof Subscription,
    )
    .map((s) => s.nsid),
)

export type StartOptions = {
  /**
   * A server already listening on the configured port (if any), whose socket
   * ozone takes over (`server.listen(handle)`) instead of listening on the
   * port.
   */
  socket?: NetServer
}

export class OzoneService {
  public ctx: AppContext
  public app: express.Application
  public server?: http.Server
  private terminator?: HttpTerminator
  private dbStatsInterval?: NodeJS.Timeout

  constructor(opts: { ctx: AppContext; app: express.Application }) {
    this.ctx = opts.ctx
    this.app = opts.app
  }

  static async create(
    cfg: OzoneConfig,
    secrets: OzoneSecrets,
    overrides?: Partial<AppContextOptions>,
    // Optional Prometheus registry. Its presence is the collection gate: when
    // omitted (dev-env, tests, self-hosted distros that don't opt in), no
    // metrics are collected and no per-request timing overhead is incurred.
    register?: prometheus.Registry,
  ): Promise<OzoneService> {
    const app = express()
    app.set('trust proxy', true)
    app.use(cors({ maxAge: DAY / SECOND }))
    app.use(loggerMiddleware)
    app.use(compression())

    const ctx = await AppContext.fromConfig(cfg, secrets, overrides, register)

    let server = createServer([], {
      validateResponse: false,
      payload: {
        jsonLimit: 100 * 1024, // 100kb
        textLimit: 100 * 1024, // 100kb
        blobLimit: 5 * 1024 * 1024, // 5mb
      },
    })

    server = API(server, ctx)

    if (register) {
      // Collect standard metrics on the nodejs runtime (GC, event loop, etc).
      prometheus.collectDefaultMetrics({ prefix: 'ozone_', register })

      // Per-XRPC-method request timing. Labeled by nsid (e.g.
      // tools.ozone.moderation.emitEvent) so every method is covered without
      // per-endpoint code. This middleware runs above the xrpc router, so
      // req.route is not yet populated; we derive the nsid from the URL instead.
      const xrpcRequestDuration = new prometheus.Histogram({
        name: 'ozone_xrpc_request_duration_seconds',
        help: 'XRPC request duration in seconds, by method',
        labelNames: ['nsid', 'method', 'code'],
        registers: [register],
      })

      app.use((req, res, next) => {
        const nsid = extractUrlNsid(req.originalUrl)
        // Only record xrpc methods; non-xrpc paths (health, robots, frontend)
        // are skipped to keep the metric's label cardinality bounded.
        if (!nsid) return next()
        // extractUrlNsid only validates path *shape*, not that the method
        // exists. A caller can hit /xrpc/<well-formed-but-bogus-nsid> (served a
        // 501), so labeling by the raw nsid lets external traffic mint unbounded
        // series and grow prom-client's memory without limit. Bucket anything
        // that isn't a registered query/procedure under a single `unknown` label.
        const end = xrpcRequestDuration.startTimer()
        res.on('finish', () => {
          end({
            nsid: KNOWN_METHODS.has(nsid) ? nsid : 'unknown',
            method: req.method,
            code: res.statusCode,
          })
        })
        next()
      })
    }

    app.use(health.createRouter(ctx))
    app.use(wellKnown.createRouter(ctx))
    app.use(server.router)
    app.use(error.handler)

    return new OzoneService({ ctx, app })
  }

  async seedInitialMembers() {
    const members: Array<{ role: Member['role']; did: DidString }> = []
    this.ctx.cfg.access.admins.forEach((did) =>
      members.push({
        role: tools.ozone.team.defs.RoleAdmin,
        did,
      }),
    )
    this.ctx.cfg.access.triage.forEach((did) =>
      members.push({
        role: tools.ozone.team.defs.RoleTriage,
        did,
      }),
    )
    this.ctx.cfg.access.moderators.forEach((did) =>
      members.push({
        role: tools.ozone.team.defs.RoleModerator,
        did,
      }),
    )

    for (const member of members) {
      const service = this.ctx.teamService(this.ctx.db)
      await service.upsert({
        ...member,
        lastUpdatedBy: this.ctx.cfg.service.did,
      })
    }
  }

  async start({ socket }: StartOptions = {}): Promise<http.Server> {
    if (this.dbStatsInterval) {
      throw new Error(`${this.constructor.name} already started`)
    }

    // Any moderator that are configured via env var may not exist in the database
    // so we need to sync them from env var to the database
    await this.seedInitialMembers()

    this.dbStatsInterval = setInterval(() => {
      dbLogger.info(
        {
          idleCount: this.ctx.db.pool.idleCount,
          totalCount: this.ctx.db.pool.totalCount,
          waitingCount: this.ctx.db.pool.waitingCount,
        },
        'db pool stats',
      )
      dbLogger.info(
        this.ctx.backgroundQueue.getStats(),
        'background queue stats',
      )
    }, 10000)
    await this.ctx.sequencer.start()
    const server = this.app.listen(socket ?? this.ctx.cfg.service.port)
    this.server = server
    server.keepAliveTimeout = 90000
    this.terminator = createHttpTerminator({ server })
    await events.once(server, 'listening')
    const { port } = server.address() as AddressInfo
    // @NOTE also checks that a socket listens on the configured port
    this.ctx.assignPort(port)
    return server
  }

  async destroy(): Promise<void> {
    clearInterval(this.dbStatsInterval)
    this.dbStatsInterval = undefined

    // @TODO Use a disposable stack when Node24 becomes the min supported version
    try {
      await this.terminator?.terminate()
    } finally {
      try {
        await this.ctx.backgroundQueue.destroy()
      } finally {
        try {
          await this.ctx.sequencer.destroy()
        } finally {
          await this.ctx.db.close()
        }
      }
    }
  }
}

export type MetricsServiceOpts = {
  // Optional readiness probe. Should reject/throw when the service cannot serve
  // traffic (e.g. database unreachable). When omitted, /readyz behaves like
  // /livez (process-alive only).
  readinessCheck?: () => Promise<void>
}

// A separate, pull-based Prometheus metrics server. Kept on its own port and
// HTTP server so private metrics and ops probes are never exposed on the public
// ozone server. Only started by an entrypoint when metrics are explicitly
// opted in. Also serves Kubernetes-style liveness (/livez) and readiness
// (/readyz) probes.
export class MetricsService {
  private terminator?: HttpTerminator

  constructor(public app: express.Application) {}

  static create(
    register: prometheus.Registry,
    opts: MetricsServiceOpts = {},
  ): MetricsService {
    const app = express()

    app.get('/metrics', async (_req, res) => {
      // Express 4 does not catch rejections from async handlers, so an
      // unguarded throw here (e.g. a custom collector failing) would surface as
      // an unhandledRejection and crash the process. Metrics are a passive
      // side-channel and must never take down the service.
      try {
        const metrics = await register.metrics()
        res.set('Content-Type', register.contentType)
        res.end(metrics)
      } catch {
        res.status(500).end()
      }
    })

    // Liveness: is the process up and the event loop responsive? No external
    // dependencies, so a transient dependency outage never causes a pod restart.
    app.get('/livez', (_req, res) => {
      res.send({ status: 'ok' })
    })

    // Readiness: can the service handle traffic right now? Runs the optional
    // readiness check (e.g. a db ping); a failure pulls the pod from the load
    // balancer without restarting it.
    app.get('/readyz', async (_req, res) => {
      if (!opts.readinessCheck) {
        return res.send({ status: 'ok' })
      }
      try {
        await opts.readinessCheck()
        res.send({ status: 'ok' })
      } catch {
        res.status(503).send({ status: 'not ready' })
      }
    })

    return new MetricsService(app)
  }

  async start(port: number): Promise<http.Server> {
    const server = this.app.listen(port)
    server.keepAliveTimeout = 90000
    this.terminator = createHttpTerminator({ server })
    await events.once(server, 'listening')
    return server
  }

  async destroy(): Promise<void> {
    await this.terminator?.terminate()
  }
}

export default OzoneService
