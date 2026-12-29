import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { connect, createServer } from 'node:net'
import { assert, describe, expect, it } from 'vitest'
import { ReservedPort } from './reserve-port.js'

describe(ReservedPort, () => {
  it('holds the port until disposed', async () => {
    const reserved = await ReservedPort.create()
    {
      await using other = createServer()
      await expect(
        once(other.listen(reserved.port), 'listening'),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof Error)
        expect(err).toHaveProperty('code', 'EADDRINUSE')
        return true
      })
    }

    await reserved[Symbol.asyncDispose]()

    await using again = createServer()
    await once(again.listen(reserved.port), 'listening')
  })

  it('closes connections made before a server takes it over', async () => {
    await using reserved = await ReservedPort.create()
    const socket = connect(reserved.port, 'localhost')
    await once(socket, 'close')
  })

  it('serves through the server that takes it over', async () => {
    await using reserved = await ReservedPort.create()
    await using server = createHttpServer((_req, res) => res.end('taken'))
    await once(server.listen(reserved.server), 'listening')

    expect(server.address()).toMatchObject({ port: reserved.port })
    const res = await fetch(reserved.url)
    await expect(res.text()).resolves.toBe('taken')
  })

  it('releases the port once the server that took it over closes', async () => {
    const reserved = await ReservedPort.create()
    {
      await using server = createHttpServer()
      await once(server.listen(reserved.server), 'listening')
    }

    // A no-op: the server closed the socket
    await reserved[Symbol.asyncDispose]()

    await using again = createServer()
    await once(again.listen(reserved.port), 'listening')
  })
})
