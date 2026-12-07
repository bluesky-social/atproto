import type * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from '../src/index.js'
import { createServer } from './_util.js'

type OnCleanup = (cleanup: () => void | PromiseLike<void>) => void

/** The base URL (`http://localhost:<port>`) of a listening server. */
export function serverUrl(server: http.Server): string {
  const { port } = server.address() as AddressInfo
  return `http://localhost:${port}`
}

/**
 * A fixture serving the XRPC server that `build` returns on a free port, and
 * closing it on teardown. Its value is the server's base URL.
 */
export function serveFixture(build: () => Server | Promise<Server>) {
  return async ({}: object, { onCleanup }: { onCleanup: OnCleanup }) => {
    const httpServer = await createServer(await build())
    onCleanup(() => httpServer[Symbol.asyncDispose]())
    return serverUrl(httpServer)
  }
}
