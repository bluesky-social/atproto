import { describe, expect, it, onTestFinished, test, vi } from 'vitest'
import type { ClientId } from '../client/client-id.js'
import { ReplayManager } from './replay-manager.js'
import { ReplayStoreMemory } from './replay-store-memory.js'
import type { ReplayStore } from './replay-store.js'

const CLIENT_ID = 'https://client.example/client-metadata.json' as ClientId

// 2001-09-09T01:46:40.500Z: half way through a second
const NOW_MS = 1_000_000_000_500
const NOW = NOW_MS / 1e3

function useFakeDate() {
  vi.useFakeTimers({ now: NOW_MS, toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

function recordingStore() {
  const unique = vi.fn<ReplayStore['unique']>(() => true)
  return { store: { unique } satisfies ReplayStore, unique }
}

const methods = [
  {
    note: 'uniqueAuth',
    call: (m: ReplayManager, until: number) =>
      m.uniqueAuth('jti', CLIENT_ID, until),
    namespace: `Auth@${CLIENT_ID}`,
  },
  {
    note: 'uniqueDpop',
    call: (m: ReplayManager, until: number) => m.uniqueDpop('jti', until),
    namespace: 'DPoP',
  },
  {
    note: 'uniqueSpaceToken',
    call: (m: ReplayManager, until: number) =>
      m.uniqueSpaceToken('delegation', 'did:plc:alice', 'jti', until),
    namespace: 'Space:delegation@did:plc:alice',
  },
]

describe(ReplayManager, () => {
  describe.each(methods)('$note', ({ call, namespace }) => {
    it('remembers the jti until acceptableUntil', async () => {
      useFakeDate()
      const { store, unique } = recordingStore()

      await call(new ReplayManager(store), 1_000_000_060)

      expect(unique).toHaveBeenCalledExactlyOnceWith(namespace, 'jti', 59_500)
    })

    test.each([
      {
        note: 'a bound with microsecond precision',
        until: NOW + 30.000001,
        timeFrame: 31_000 - 500,
      },
      {
        note: 'a bound already past within the current second',
        until: NOW - 0.2,
        timeFrame: 500,
      },
      { note: 'a bound already past', until: NOW - 60, timeFrame: 1 },
      { note: 'the current instant', until: NOW, timeFrame: 500 },
    ])(
      'gives $note an integer time frame, up to the next whole second',
      async ({ until, timeFrame }) => {
        useFakeDate()
        const { store, unique } = recordingStore()

        await call(new ReplayManager(store), until)

        const [, , actual] = unique.mock.calls[0]
        expect(actual).toBe(timeFrame)
        expect(Number.isSafeInteger(actual)).toBe(true)
        expect(actual).toBeGreaterThanOrEqual(1)
      },
    )

    it('clamps a huge bound to a time frame Redis accepts', async () => {
      const { store, unique } = recordingStore()

      await call(new ReplayManager(store), 1e300)

      const [, , actual] = unique.mock.calls[0]
      expect(Number.isSafeInteger(actual)).toBe(true)
      expect(actual).toBeLessThanOrEqual(2.6e14)
    })

    test.each([
      { note: 'Infinity', until: Infinity },
      { note: 'NaN', until: NaN },
      { note: 'undefined', until: undefined as unknown as number },
    ])('throws a plain Error for $note', async ({ until }) => {
      const { store, unique } = recordingStore()

      await expect(call(new ReplayManager(store), until)).rejects.toSatisfy(
        (err) => {
          expect(err).toBeInstanceOf(Error)
          expect(err).not.toBeInstanceOf(TypeError)
          return true
        },
      )
      expect(unique).not.toHaveBeenCalled()
    })

    it('still holds the jti one millisecond before acceptableUntil', async () => {
      useFakeDate()
      const manager = new ReplayManager(new ReplayStoreMemory())
      const until = Math.floor(NOW) + 60

      await expect(call(manager, until)).resolves.toBe(true)

      vi.setSystemTime(until * 1e3 - 1)
      await expect(call(manager, until)).resolves.toBe(false)
    })
  })
})
