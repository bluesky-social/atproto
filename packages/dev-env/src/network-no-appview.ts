import { allFulfilled } from '@atproto/common-web'
import type { SkeletonHandler } from '@atproto/pds'
import { TestFeedGen } from './feed-gen.js'
import { TestPds } from './pds.js'
import { TestPlc } from './plc.js'
import { SeedClient } from './seed/client.js'
import { SetupStack, disposableStack } from './setup-stack.js'
import type { TestServerParams } from './types.js'
import { mockNetworkUtilities } from './util.js'

export class TestNetworkNoAppView implements AsyncDisposable {
  feedGens: TestFeedGen[] = []
  readonly #disposable: AsyncDisposable

  constructor(
    public plc: TestPlc,
    public pds: TestPds,
    disposable?: AsyncDisposable,
  ) {
    this.#disposable =
      disposable ??
      disposableStack((stack) => {
        stack.use(plc)
        stack.use(pds)
      })
  }

  static async create(
    params: Partial<TestServerParams> = {},
  ): Promise<TestNetworkNoAppView> {
    await using stack = new SetupStack()
    const plc = await TestPlc.create(params.plc ?? {})
    stack.use(plc)
    const pds = await TestPds.create({
      didPlcUrl: plc.url,
      ...params.pds,
    })
    stack.use(pds)

    mockNetworkUtilities(pds)

    return new TestNetworkNoAppView(plc, pds, stack.move())
  }

  async createFeedGen(
    feeds: Record<string, SkeletonHandler>,
  ): Promise<TestFeedGen> {
    const fg = await TestFeedGen.create(this.plc.url, feeds)
    this.feedGens.push(fg)
    return fg
  }

  getSeedClient(): SeedClient<typeof this> {
    const agent = this.pds.getAgent()
    const client = this.pds.getClient()
    return new SeedClient(this, agent, client)
  }

  async processAll() {
    await this.pds.processAll()
  }

  async close() {
    try {
      // @NOTE created after create() returned, so they aren't on the stack
      await allFulfilled(this.feedGens.map((fg) => fg.close()))
    } finally {
      await this.#disposable[Symbol.asyncDispose]()
    }
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}
