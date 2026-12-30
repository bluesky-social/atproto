import assert from 'node:assert'
import cluster from 'node:cluster'
import { BskyAppView, ServerConfig } from '@atproto/bsky'
import { Secp256k1Keypair } from '@atproto/crypto'

const SHUTDOWN_TIMEOUT_BUFFER_MS = 90_000
const config = ServerConfig.readEnv()
const shutdownTimeoutMs = config.httpDrainTimeoutMs + SHUTDOWN_TIMEOUT_BUFFER_MS

const main = async () => {
  const env = getEnv()
  assert(env.serviceSigningKey, 'must set BSKY_SERVICE_SIGNING_KEY')
  const signingKey = await Secp256k1Keypair.import(env.serviceSigningKey)
  const bsky = BskyAppView.create({ config, signingKey })
  const startPromise = bsky.start()

  // Graceful shutdown (see also https://aws.amazon.com/blogs/containers/graceful-shutdowns-with-ecs/)
  let shutdownPromise: Promise<void> | undefined
  const shutdown = () => {
    if (shutdownPromise) return
    setTimeout(() => {
      console.error('AppView failed to stop gracefully; forcing shutdown')
      process.kill(process.pid, 'SIGKILL')
    }, shutdownTimeoutMs).unref()
    shutdownPromise = startPromise
      .catch((err) => {
        console.error('failed to start AppView before shutdown', err)
        process.exitCode = 1
      })
      .then(() => bsky.destroy())
      .catch((err) => {
        console.error('failed to shut down AppView cleanly', err)
        process.exitCode = 1
      })
      .finally(() => {
        if (process.connected) process.disconnect()
      })
  }

  process.on('SIGTERM', shutdown)
  process.on('disconnect', shutdown) // when clustering

  try {
    await startPromise
  } catch (err) {
    if (!shutdownPromise) throw err
  }
}

const getEnv = () => ({
  serviceSigningKey: process.env.BSKY_SERVICE_SIGNING_KEY || undefined,
})

const parseWorkerCount = (value: string | undefined) => {
  if (!value) return
  const workerCount = Number(value)
  assert(
    Number.isInteger(workerCount) && workerCount > 0,
    'CLUSTER_WORKER_COUNT must be a positive integer',
  )
  return workerCount
}

const workerCount = parseWorkerCount(process.env.CLUSTER_WORKER_COUNT)

if (workerCount) {
  if (cluster.isPrimary) {
    console.log(`primary ${process.pid} is running`)
    const workers = new Set<ReturnType<typeof cluster.fork>>()
    for (let i = 0; i < workerCount; ++i) {
      workers.add(cluster.fork())
    }

    let teardown = false
    const shutdownWorkers = (exitCode?: number) => {
      if (teardown) return
      teardown = true
      if (exitCode !== undefined) process.exitCode = exitCode
      console.log('shutting down workers')
      workers.forEach((worker) => worker.process.kill('SIGTERM'))
      setTimeout(() => {
        console.error('workers failed to stop gracefully; forcing shutdown')
        workers.forEach((worker) => worker.process.kill('SIGKILL'))
      }, shutdownTimeoutMs).unref()
    }

    cluster.on('exit', (worker, code, signal) => {
      workers.delete(worker)

      if (teardown) {
        if (code !== 0 || signal) process.exitCode = 1
        return
      }

      console.error(
        `worker ${worker.process.pid} exited unexpectedly (code ${code}, signal ${signal ?? 'none'}); shutting down pod`,
      )
      shutdownWorkers(1)
    })
    process.on('SIGTERM', () => shutdownWorkers())
  } else {
    console.log(`worker ${process.pid} is running`)
    main()
  }
} else {
  main() // non-clustering
}
