import { execFile } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Request } from 'express'
import { describe, expect, it, vi } from 'vitest'
import {
  markXrpcForwarded,
  startXrpcUpstreamCall,
  suppressXrpcUpstreamTracking,
} from '@atproto-labs/opentelemetry-node'
import {
  markForwarded,
  runTasksUntracked,
  trackAsUpstream,
} from './instrumentation.js'

vi.mock('@atproto-labs/opentelemetry-node', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markXrpcForwarded: vi.fn(),
  startXrpcUpstreamCall: vi.fn(),
  suppressXrpcUpstreamTracking: vi.fn((ctx) => ctx),
}))

describe(markForwarded, () => {
  it('marks the request it is called with as forwarded', () => {
    const original = vi.fn((_ctx: unknown, _req: Request) => 'result')
    const req = {} as Request

    expect(markForwarded(original)('ctx', req)).toBe('result')
    expect(markXrpcForwarded).toHaveBeenCalledWith(req)
    expect(original).toHaveBeenCalledWith('ctx', req)
  })
})

describe(runTasksUntracked, () => {
  it('runs the queued tasks in a context with upstream tracking suppressed', async () => {
    const add = vi.fn()
    const task = vi.fn(async () => {})
    const signal = new AbortController().signal

    runTasksUntracked(add).call({} as never, task)
    const [queued] = add.mock.calls[0]
    await queued('ctx', signal)

    expect(suppressXrpcUpstreamTracking).toHaveBeenCalled()
    expect(task).toHaveBeenCalledWith('ctx', signal)
  })
})

describe(trackAsUpstream, () => {
  it.for([
    { note: 'granted', settle: async () => () => {} },
    {
      note: 'rejected',
      settle: async (): Promise<() => void> => {
        throw new Error('queue full')
      },
    },
  ])('ends the upstream wait once $note', async ({ settle }) => {
    const end = vi.fn()
    vi.mocked(startXrpcUpstreamCall).mockReturnValueOnce(end)

    const acquire = trackAsUpstream(settle)
    await acquire.call({} as never).catch(() => {})

    expect(end).toHaveBeenCalledOnce()
  })
})

// Guards that the PDS's telemetry module instruments the PDS's own modules,
// which needs a separate process (see
// packages/internal/opentelemetry-node/tests/better-sqlite3.test.ts). Runs
// against "./dist": build the PDS first.
it('instruments the PDS modules when loaded with "node --import"', async () => {
  const dist = (name: string) =>
    pathToFileURL(fileURLToPath(new URL(`../dist/${name}`, import.meta.url)))
      .href
  const script = `
    const [pipethrough, background, proxyLimiter, xrpcServer] = await Promise.all([
      import(${JSON.stringify(dist('pipethrough.js'))}),
      import(${JSON.stringify(dist('background.js'))}),
      import(${JSON.stringify(dist('proxy-limiter.js'))}),
      import('@atproto/xrpc-server'),
    ])
    const isWrapped = (fn) => fn.__wrapped === true
    process.stdout.write(JSON.stringify({
      pipethrough: isWrapped(pipethrough.pipethrough),
      parseProxyInfo: isWrapped(pipethrough.parseProxyInfo),
      backgroundQueueAdd: isWrapped(background.BackgroundQueue.prototype.add),
      proxyLimiterAcquire: isWrapped(proxyLimiter.ProxyLimiter.prototype.acquire),
      createHandlerInternal: isWrapped(xrpcServer.Server.prototype.createHandlerInternal),
    }))
  `
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OTEL_')),
  )

  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--import', dist('telemetry.js'), '--input-type=module', '-e', script],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...env,
        // Enables the SDK. No spans are made, so none are exported on exit.
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:1',
      },
    },
  )

  expect(JSON.parse(stdout)).toEqual({
    pipethrough: true,
    parseProxyInfo: true,
    backgroundQueueAdd: true,
    proxyLimiterAcquire: true,
    createHandlerInternal: true,
  })
})
