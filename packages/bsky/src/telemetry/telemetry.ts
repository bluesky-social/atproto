import cluster from 'node:cluster'
import pkg from '@atproto/bsky/package.json' with { type: 'json' }
import { setup } from '@atproto-labs/opentelemetry-node'
import { workerResourceAttributes } from './resource-attributes.js'

const processInstanceId = process.env.HOSTNAME ?? String(process.pid)

await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  defaultResourceAttributes: workerResourceAttributes(
    processInstanceId,
    cluster.worker?.id,
  ),
}))
