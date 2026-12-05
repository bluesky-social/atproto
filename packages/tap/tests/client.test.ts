import { once } from 'node:events'
import type * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import { default as express } from 'express'
import { createHttpTerminator } from 'http-terminator'
import { describe, expect, test } from 'vitest'
import { Tap } from '../src/client.js'

type RecordedRequest = {
  path: string
  method: string
  body?: unknown
  headers: http.IncomingHttpHeaders
}

const it = test
  // A Tap service that records the requests it receives
  .extend('server', { scope: 'file' }, async ({}, { onCleanup }) => {
    const app = express()
    app.use(express.json())

    const requests: RecordedRequest[] = []

    app.post('/repos/add', (req, res) => {
      requests.push({
        path: req.path,
        method: req.method,
        body: req.body,
        headers: req.headers,
      })
      res.sendStatus(200)
    })

    app.post('/repos/remove', (req, res) => {
      requests.push({
        path: req.path,
        method: req.method,
        body: req.body,
        headers: req.headers,
      })
      res.sendStatus(200)
    })

    app.get('/resolve/:did', (req, res) => {
      requests.push({
        path: req.path,
        method: req.method,
        headers: req.headers,
      })
      if (req.params.did === 'did:example:notfound') {
        res.sendStatus(404)
        return
      }
      res.json({
        id: req.params.did,
        alsoKnownAs: ['at://alice.test'],
        verificationMethod: [],
        service: [],
      })
    })

    app.get('/info/:did', (req, res) => {
      requests.push({
        path: req.path,
        method: req.method,
        headers: req.headers,
      })
      res.json({
        did: req.params.did,
        handle: 'alice.test',
        state: 'active',
        rev: '3abc123',
        records: 42,
      })
    })

    await using stack = new AsyncDisposableStack()
    const server = app.listen()
    const terminator = createHttpTerminator({ server })
    stack.defer(() => terminator.terminate())
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { url: `http://localhost:${port}`, requests }
  })
  .extend('tap', { scope: 'file' }, ({ server }) => {
    return new Tap(server.url, { adminPassword: 'secret' })
  })
  // The requests the server received during the test
  .extend('requests', ({ server }) => {
    server.requests.length = 0
    return server.requests
  })
  // A Tap client of a service that fails every request
  .extend('failingTap', { scope: 'file' }, async ({}, { onCleanup }) => {
    const app = express()
    app.use(express.json())

    app.post('/repos/add', (_req, res) => {
      res.status(500).send('Internal Server Error')
    })

    app.get('/info/:did', (_req, res) => {
      res.status(500).send('Internal Server Error')
    })

    await using stack = new AsyncDisposableStack()
    const server = app.listen(0)
    const terminator = createHttpTerminator({ server })
    stack.defer(() => terminator.terminate())
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return new Tap(`http://localhost:${port}`)
  })

describe('Tap client', () => {
  describe('constructor', () => {
    it('accepts http URL', () => {
      const tap = new Tap('http://localhost:8080')
      expect(tap.url).toBe('http://localhost:8080')
    })

    it('accepts https URL', () => {
      const tap = new Tap('https://example.com')
      expect(tap.url).toBe('https://example.com')
    })

    it('throws on invalid URL', () => {
      expect(() => new Tap('ws://localhost:8080')).toThrow(
        'Invalid URL, expected http:// or https://',
      )
      expect(() => new Tap('localhost:8080')).toThrow(
        'Invalid URL, expected http:// or https://',
      )
    })
  })

  describe('HTTP methods', () => {
    describe('addRepos', () => {
      it('sends POST to /repos/add with dids', async ({ tap, requests }) => {
        await tap.addRepos(['did:example:alice', 'did:example:bob'])
        expect(requests).toHaveLength(1)
        expect(requests[0].path).toBe('/repos/add')
        expect(requests[0].method).toBe('POST')
        expect(requests[0].body).toEqual({
          dids: ['did:example:alice', 'did:example:bob'],
        })
      })

      it('includes auth header', async ({ tap, requests }) => {
        await tap.addRepos(['did:example:alice'])
        expect(requests[0].headers.authorization).toBe('Basic YWRtaW46c2VjcmV0')
      })
    })

    describe('removeRepos', () => {
      it('sends POST to /repos/remove with dids', async ({ tap, requests }) => {
        await tap.removeRepos(['did:example:alice'])
        expect(requests).toHaveLength(1)
        expect(requests[0].path).toBe('/repos/remove')
        expect(requests[0].method).toBe('POST')
        expect(requests[0].body).toEqual({ dids: ['did:example:alice'] })
      })
    })

    describe('resolveDid', () => {
      it('fetches and parses DID document', async ({ tap }) => {
        const doc = await tap.resolveDid('did:example:alice')
        expect(doc).not.toBeNull()
        expect(doc?.id).toBe('did:example:alice')
        expect(doc?.alsoKnownAs).toEqual(['at://alice.test'])
      })

      it('returns null for 404', async ({ tap }) => {
        const doc = await tap.resolveDid('did:example:notfound')
        expect(doc).toBeNull()
      })
    })

    describe('getRepoInfo', () => {
      it('fetches and parses repo info', async ({ tap }) => {
        const info = await tap.getRepoInfo('did:example:alice')
        expect(info.did).toBe('did:example:alice')
        expect(info.handle).toBe('alice.test')
        expect(info.state).toBe('active')
        expect(info.records).toBe(42)
      })
    })
  })

  describe('HTTP error handling', () => {
    it('throws on addRepos failure', async ({ failingTap }) => {
      await expect(failingTap.addRepos(['did:example:alice'])).rejects.toThrow(
        'Failed to add repos',
      )
    })

    it('throws on getRepoInfo failure', async ({ failingTap }) => {
      await expect(failingTap.getRepoInfo('did:example:alice')).rejects.toThrow(
        'Failed to get repo info',
      )
    })
  })
})
