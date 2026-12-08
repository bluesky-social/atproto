import { describe, expect, it, vi } from 'vitest'
import type { AddressInfo } from 'ws'
import { MAX_CBOR_NESTED_LEVELS } from '@atproto/lex-data'
import { TapChannel, type TapHandler } from '../src/channel.js'
import type { TapEvent } from '../src/types.js'
import { createWebSocketServer } from './_util.js'

const createRecordEvent = (id: number) => ({
  id,
  type: 'record' as const,
  record: {
    did: 'did:example:alice',
    rev: '3abc123',
    collection: 'com.example.post',
    rkey: 'abc123',
    action: 'create' as const,
    record: { text: 'hello' },
    cid: 'bafyreiclp443lavogvhj3d2ob2cxbfuscni2k5jk7bebjzg7khl3esabwq',
    live: true,
  },
})

const createIdentityEvent = (id: number) => ({
  id,
  type: 'identity' as const,
  identity: {
    did: 'did:example:alice',
    handle: 'alice.test',
    is_active: true,
    status: 'active' as const,
  },
})

describe('TapChannel', () => {
  describe('receiving events', () => {
    it('receives and parses record events', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedEvents: TapEvent[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createRecordEvent(1)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            socket.close()
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (evt, opts) => {
          receivedEvents.push(evt)
          await opts.ack()
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedEvents).toHaveLength(1)
      expect(receivedEvents[0].type).toBe('record')
      expect(receivedEvents[0].did).toBe('did:example:alice')
      if (receivedEvents[0].type === 'record') {
        expect(receivedEvents[0].collection).toBe('com.example.post')
        expect(receivedEvents[0].action).toBe('create')
      }
    })

    it('receives record events whose record is nested MAX_CBOR_NESTED_LEVELS deep', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      // A record whose deepest container sits MAX_CBOR_NESTED_LEVELS levels
      // below its root, which the event wraps two levels deeper.
      let deep: object = {}
      for (let i = 1; i < MAX_CBOR_NESTED_LEVELS; i++) deep = { x: deep }
      const event = createRecordEvent(1)
      event.record.record = {
        text: 'hello',
        deep,
      } as typeof event.record.record

      const receivedEvents: TapEvent[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(event))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            socket.close()
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (evt, opts) => {
          receivedEvents.push(evt)
          await opts.ack()
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedEvents).toHaveLength(1)
      expect(receivedEvents[0].type).toBe('record')
    })

    it('receives and parses identity events', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedEvents: TapEvent[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createIdentityEvent(1)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            socket.close()
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (evt, opts) => {
          receivedEvents.push(evt)
          await opts.ack()
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedEvents).toHaveLength(1)
      expect(receivedEvents[0].type).toBe('identity')
      expect(receivedEvents[0].did).toBe('did:example:alice')
      if (receivedEvents[0].type === 'identity') {
        expect(receivedEvents[0].handle).toBe('alice.test')
        expect(receivedEvents[0].status).toBe('active')
      }
    })
  })

  describe('ack behavior', () => {
    it('sends ack when handler calls ack()', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedAcks: number[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createRecordEvent(42)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            receivedAcks.push(msg.id)
            socket.close()
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (_evt, opts) => {
          await opts.ack()
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedAcks).toEqual([42])
    })

    it('does not send ack if handler throws', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedAcks: number[] = []
      const errors: Error[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createRecordEvent(1)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            receivedAcks.push(msg.id)
          }
        })
        // Close after a short delay to let error propagate
        setTimeout(() => socket.close(), 100)
      })

      const handler: TapHandler = {
        onEvent: async () => {
          throw new Error('Handler failed')
        },
        onError: (err) => {
          errors.push(err)
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedAcks).toHaveLength(0)
      expect(errors).toHaveLength(1)
      expect(errors[0].message).toContain('Failed to process event')
    })

    it('does not send ack if handler does not call ack()', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedAcks: number[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createRecordEvent(1)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            receivedAcks.push(msg.id)
          }
        })
        // Close after a short delay
        setTimeout(() => socket.close(), 100)
      })

      const handler: TapHandler = {
        onEvent: async () => {
          // Don't call ack
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedAcks).toHaveLength(0)
    })

    it('handles reconnection and receives events from new connection', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedEvents: TapEvent[] = []
      const receivedAcks: number[] = []
      let connectionCount = 0

      server.on('connection', (socket) => {
        connectionCount++
        // Send a different event each connection
        const eventId = connectionCount
        socket.send(JSON.stringify(createRecordEvent(eventId)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            receivedAcks.push(msg.id)
            if (connectionCount === 1) {
              // After first ack, terminate to trigger reconnect
              socket.terminate()
            } else {
              // After second ack, close cleanly
              socket.close()
            }
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (evt, opts) => {
          receivedEvents.push(evt)
          await opts.ack()
        },
        onError: () => {},
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler, {
        maxReconnectSeconds: 1,
      })

      await channel.start()

      // Should have connected twice and received two events
      expect(connectionCount).toBe(2)
      expect(receivedEvents).toHaveLength(2)
      expect(receivedEvents[0].id).toBe(1)
      expect(receivedEvents[1].id).toBe(2)
      expect(receivedAcks).toContain(1)
      expect(receivedAcks).toContain(2)
    })
  })

  describe('ack delivery', () => {
    it('does not hang when a handler awaits an ack across a dropped connection', async () => {
      // Both shipped indexers `await opts.ack()` inside onEvent. A handler runs
      // inside the iteration, and a reconnect only happens when the iteration
      // advances, so an ack that awaited confirmed delivery would block the very
      // pull delivery depends on. That deadlock reproduces against the
      // pre-migration client: it hung past a 15s timeout, and destroy() couldn't
      // unwind it either.
      //
      // So ackEvent resolves once the ack has been sent, or recorded for the next
      // connection. It can't promise the peer processed it, since `send()`
      // resolves on hand-off — an ack handed to a socket that then dies is lost,
      // and Tap's at-least-once redelivery covers that.
      await using server = await createWebSocketServer()
      const { port } = server.address() as AddressInfo

      let connections = 0
      server.on('connection', (socket) => {
        const isFirst = ++connections === 1
        socket.on('message', () => socket.close())
        if (isFirst) {
          // Deliver, then drop abruptly (1006 — retryable here).
          socket.send(JSON.stringify(createRecordEvent(7)))
          socket.terminate()
        }
      })

      const handler: TapHandler = {
        onEvent: async (_evt, opts) => {
          await opts.ack()
        },
        onError: () => {},
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler, {
        maxReconnectSeconds: 0,
      })

      const consume = channel.start().catch(() => {})
      // The load-bearing assertion: the handler's awaited ack resolved, so the
      // loop kept pulling and reconnected. Before the fix the pull was blocked on
      // the ack and the ack on the pull.
      await vi.waitFor(() => expect(connections).toBeGreaterThan(1))
      await channel.destroy()
      await consume
    })

    it('lands an ack recorded while no connection was live', async () => {
      // The other half: with no sender at ack time, the ack is recorded and
      // flushed by `onConnect`, which runs off the socket's own event and so
      // doesn't depend on the iteration advancing.
      await using server = await createWebSocketServer()
      const { port } = server.address() as AddressInfo

      const acksByConnection: number[][] = []
      server.on('connection', (socket) => {
        const index = acksByConnection.push([]) - 1
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            acksByConnection[index].push(msg.id)
            socket.close()
          }
        })
      })

      const handler: TapHandler = {
        onEvent: () => {},
        onError: () => {},
      }
      await using channel = new TapChannel(`ws://localhost:${port}`, handler, {
        maxReconnectSeconds: 0,
      })

      // Ack before anything connected, so there's nothing to hand off to.
      await channel.ackEvent(7)
      const consume = channel.start().catch(() => {})
      await vi.waitFor(() =>
        expect(acksByConnection.some((acks) => acks.includes(7))).toBe(true),
      )
      await channel.destroy()
      await consume
    })
  })

  describe('multiple events', () => {
    it('processes multiple events in sequence', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const receivedEvents: TapEvent[] = []
      const receivedAcks: number[] = []

      server.on('connection', (socket) => {
        socket.send(JSON.stringify(createRecordEvent(1)))
        socket.send(JSON.stringify(createRecordEvent(2)))
        socket.send(JSON.stringify(createIdentityEvent(3)))
        socket.on('message', (data) => {
          const msg = JSON.parse(data.toString())
          if (msg.type === 'ack') {
            receivedAcks.push(msg.id)
            if (receivedAcks.length === 3) {
              socket.close()
            }
          }
        })
      })

      const handler: TapHandler = {
        onEvent: async (evt, opts) => {
          receivedEvents.push(evt)
          await opts.ack()
        },
        onError: (err) => {
          throw err
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(receivedEvents).toHaveLength(3)
      expect(receivedEvents[0].id).toBe(1)
      expect(receivedEvents[1].id).toBe(2)
      expect(receivedEvents[2].id).toBe(3)
      expect(receivedAcks).toEqual([1, 2, 3])
    })
  })

  describe('auth', () => {
    it('includes auth header when adminPassword is provided', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      let receivedAuthHeader: string | undefined

      server.on('connection', (socket, request) => {
        receivedAuthHeader = request.headers.authorization
        socket.close()
      })

      const handler: TapHandler = {
        onEvent: async () => {},
        onError: () => {},
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler, {
        adminPassword: 'secret',
      })
      await channel.start()

      expect(receivedAuthHeader).toBe('Basic YWRtaW46c2VjcmV0')
    })
  })

  describe('error handling', () => {
    it('calls onError for malformed messages', async () => {
      await using server = await createWebSocketServer()

      const { port } = server.address() as AddressInfo

      const errors: Error[] = []

      server.on('connection', (socket) => {
        socket.send('not valid json')
        setTimeout(() => socket.close(), 100)
      })

      const handler: TapHandler = {
        onEvent: async () => {},
        onError: (err) => {
          errors.push(err)
        },
      }

      await using channel = new TapChannel(`ws://localhost:${port}`, handler)
      await channel.start()

      expect(errors).toHaveLength(1)
      expect(errors[0].message).toBe('Failed to parse message')
    })
  })
})
