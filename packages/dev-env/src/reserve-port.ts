import { once } from 'node:events'
import { type AddressInfo, type Server, createServer } from 'node:net'

/**
 * A socket listening on a port, held for the server that takes it over with
 * `listen(reserved.server)`. Unlike a port number picked ahead of time, the
 * port stays bound until then: a service whose config names its own URL can be
 * configured with it without another process being given the port meanwhile.
 *
 * A connection made before the takeover is closed at once, so that its client
 * fails (and retries) as it would on a refused connection, rather than hang.
 *
 * Register it for disposal before the server that takes it over, so that it
 * is disposed after that server: disposing it closes the socket if no server
 * took it over, and does nothing once that server closed it.
 */
export class ReservedPort implements AsyncDisposable {
  /**
   * Listens on `port`, or on one the OS picks, and holds the socket until a
   * server takes it over.
   */
  static async create(port = 0): Promise<ReservedPort> {
    const server = createServer((socket) => socket.destroy())
    try {
      await once(server.listen(port), 'listening')
    } catch (err) {
      await server[Symbol.asyncDispose]()
      throw err
    }
    const address = server.address() as AddressInfo
    return new ReservedPort(server, address.port)
  }

  private constructor(
    readonly server: Server,
    readonly port: number,
  ) {}

  get url(): `http://localhost:${number}` {
    return `http://localhost:${this.port}`
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.server[Symbol.asyncDispose]()
  }
}
