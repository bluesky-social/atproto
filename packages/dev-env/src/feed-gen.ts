import events from 'node:events'
import type http from 'node:http'
import type { AddressInfo } from 'node:net'
import * as plc from '@did-plc/lib'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { Secp256k1Keypair } from '@atproto/crypto'
import { type SkeletonHandler, app } from '@atproto/pds'
import type { AtUriString, DidString } from '@atproto/syntax'
import { InvalidRequestError, createServer } from '@atproto/xrpc-server'
import { SetupStack } from './setup-stack.js'

export class TestFeedGen implements AsyncDisposable {
  private terminator: HttpTerminator
  private terminatorPromise?: Promise<void>

  get destroyed() {
    return this.terminatorPromise != null
  }

  constructor(
    public port: number,
    public server: http.Server,
    public did: string,
  ) {
    this.terminator = createHttpTerminator({ server })
  }

  static async create(
    plcUrl: string,
    feeds: Record<string, SkeletonHandler>,
  ): Promise<TestFeedGen> {
    const xrpcServer = createServer()
    await using stack = new SetupStack()
    // A port the OS picks
    const httpServer = stack.use(xrpcServer.listen(0))
    await events.once(httpServer, 'listening')
    const { port } = httpServer.address() as AddressInfo
    // @NOTE Created once the server listens, as its document names the URL. No
    // request comes before create() returns, so the routes are added after.
    const did = await createFgDid(plcUrl, port)

    xrpcServer.add(app.bsky.feed.getFeedSkeleton, async (args) => {
      const handler = feeds[args.params.feed]
      if (!handler) {
        throw new InvalidRequestError('unknown feed', 'UnknownFeed')
      }
      return handler(args)
    })

    xrpcServer.add(app.bsky.feed.describeFeedGenerator, async () => {
      return {
        encoding: 'application/json' as const,
        body: {
          did,
          feeds: (Object.keys(feeds) as AtUriString[]).map((uri) => ({
            uri,
          })),
        },
      }
    })

    const feedGen = new TestFeedGen(port, httpServer, did)
    // @NOTE The feed gen closes the server from now on
    stack.move()
    return feedGen
  }

  close(): Promise<void> {
    return (this.terminatorPromise ??= this.terminator.terminate())
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}

const createFgDid = async (
  plcUrl: string,
  port: number,
): Promise<DidString> => {
  const keypair = await Secp256k1Keypair.create()
  const plcClient = new plc.Client(plcUrl)
  const op = await plc.signOperation(
    {
      type: 'plc_operation',
      verificationMethods: {
        atproto: keypair.did(),
      },
      rotationKeys: [keypair.did()],
      alsoKnownAs: [],
      services: {
        bsky_fg: {
          type: 'BskyFeedGenerator',
          endpoint: `http://localhost:${port}`,
        },
      },
      prev: null,
    },
    keypair,
  )
  const did = await plc.didForCreateOp(op)
  await plcClient.sendOperation(did, op)
  return did as DidString
}
