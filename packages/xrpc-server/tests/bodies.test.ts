import assert from 'node:assert'
import { type IncomingMessage, request } from 'node:http'
import { Readable } from 'node:stream'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { describe, expect, expectTypeOf, test, vi } from 'vitest'
import { cidForCbor } from '@atproto/common'
import { randomBytes } from '@atproto/crypto'
import { Client } from '@atproto/lex-client'
import { l } from '@atproto/lex-schema'
import { type LexiconDoc, Lexicons } from '@atproto/lexicon'
import { ResponseType, XrpcClient } from '@atproto/xrpc'
import * as xrpcServer from '../src/index.js'
import { logger } from '../src/logger.js'
import { createLexiconInputVerifier } from '../src/util.js'
import { serveFixture } from './_fixtures.js'
import { buildAddLexicons, buildMethodLexicons } from './_util.js'

const BLOB_LIMIT = 5000

const LEXICONS = [
  {
    lexicon: 1,
    id: 'io.example.validationTest',
    defs: {
      main: {
        type: 'procedure',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['foo'],
            properties: {
              foo: { type: 'string' },
              bar: { type: 'integer' },
              date: { type: 'string', format: 'datetime' },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['foo'],
            properties: {
              foo: { type: 'string' },
              bar: { type: 'integer' },
              date: { type: 'string', format: 'datetime' },
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.validationTestTwo',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['foo'],
            properties: {
              foo: { type: 'string' },
              bar: { type: 'integer' },
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.blobTest',
    defs: {
      main: {
        type: 'procedure',
        input: {
          encoding: '*/*',
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['cid'],
            properties: {
              cid: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.noInput',
    defs: {
      main: {
        type: 'procedure',
      },
    },
  },
] as const satisfies LexiconDoc[]

const handlers = {
  'io.example.validationTest': (ctx: xrpcServer.HandlerContext) => {
    assert(!(ctx.input?.body instanceof Readable), 'Input is readable')

    return {
      encoding: 'application/json',
      body: ctx.input?.body ?? null,
    }
  },
  'io.example.validationTestTwo': () => {
    return {
      encoding: 'application/json',
      body: { wrong: 'data' },
    }
  },
  'io.example.blobTest': async (ctx: xrpcServer.HandlerContext) => {
    assert(ctx.input?.body != null, 'Input body is required')
    const buffer = await consumeInput(ctx.input.body)
    const cid = await cidForCbor(buffer)
    return {
      encoding: 'application/json',
      body: { cid: cid.toString() },
    }
  },
  'io.example.noInput': () => undefined,
}

const NESTED_LEXICONS = [
  {
    lexicon: 1,
    id: 'io.example.deeplyNestedStructure',
    defs: {
      main: {
        type: 'procedure',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            properties: {
              value: { type: 'unknown' },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            properties: {
              value: { type: 'unknown' },
            },
          },
        },
      },
    },
  },
] as const satisfies LexiconDoc[]

const nestedHandlers = {
  'io.example.deeplyNestedStructure': async (
    ctx: xrpcServer.HandlerContext,
  ) => {
    return {
      encoding: 'application/json',
      body: {
        value:
          (ctx.input?.body as any)?.value ??
          (() => {
            let nested: [] | unknown = []
            for (let i = 0; i < 4000; i++) nested = [nested]
            return { nested }
          })(),
      },
    }
  },
}

function createNoInputVerifier() {
  const lexicons = new Lexicons(structuredClone(LEXICONS))
  const def = lexicons.getDef('io.example.noInput')
  assert(def?.type === 'procedure')
  return createLexiconInputVerifier('io.example.noInput', def, {}, lexicons)
}

describe('schema-based handler inputs', () => {
  const schema = l.procedure(
    'io.example.defaults',
    l.params(),
    l.jsonPayload({
      name: l.string(),
      limit: l.optional(l.withDefault(l.integer(), 50)),
      includePins: l.optional(l.withDefault(l.boolean(), false)),
      cursor: l.optional(l.string()),
      nested: l.object({ count: l.optional(l.withDefault(l.integer(), 1)) }),
    }),
    l.payload('application/json'),
  )

  const it = test.extend(
    'url',
    serveFixture(() => {
      const server = xrpcServer.createServer()
      server.add(schema, ({ input }) => {
        expectTypeOf(input.encoding).toEqualTypeOf<'application/json'>()
        expectTypeOf(input.body).toEqualTypeOf<{
          name: string
          limit: number
          includePins: boolean
          cursor?: string
          nested: { count: number }
        }>()
        return input
      })
      return server
    }),
  )

  it('fills in omitted defaults before calling the handler', async ({
    url,
  }) => {
    const client = new Client(url)
    const body = await client.call(schema, { name: 'test', nested: {} })
    expect(body).toEqual({
      name: 'test',
      limit: 50,
      includePins: false,
      nested: { count: 1 },
    })
  })
})

describe('inputProcessingOptions on lexicon-based methods', () => {
  const handler = () => ({
    encoding: 'application/json',
    body: { foo: 'hello' },
  })

  test('are rejected when set on the route', () => {
    const server = xrpcServer.createServer(structuredClone(LEXICONS))
    expect(() =>
      server.method('io.example.validationTest', {
        opts: { inputProcessingOptions: { strict: true } },
        handler,
      }),
    ).toThrow('inputProcessingOptions is not supported with method()')
  })

  test('are ignored when set server-wide', () => {
    const server = xrpcServer.createServer(structuredClone(LEXICONS), {
      payload: { inputProcessingOptions: { strict: true } },
    })
    expect(() =>
      server.method('io.example.validationTest', { handler }),
    ).not.toThrow()
  })
})

describe('no-input verifier body draining', () => {
  test('drains a non-empty chunked body before rejecting it', async () => {
    const verify = createNoInputVerifier()
    const req = new Readable({ read() {} }) as IncomingMessage
    req.headers = { 'transfer-encoding': 'chunked' }

    let settled = false
    const verification = verify(req as never, undefined as never).finally(
      () => (settled = true),
    )
    req.push('unexpected')
    await new Promise((resolve) => setImmediate(resolve))
    expect(settled).toBe(false)

    req.push(null)
    await expect(verification).rejects.toMatchObject({
      type: ResponseType.InvalidRequest,
      message: 'A request body was provided when none was expected',
    })
  })

  test('wraps errors while draining an unexpected body', async () => {
    const verify = createNoInputVerifier()
    const req = new Readable({ read() {} }) as IncomingMessage
    req.headers = { 'transfer-encoding': 'chunked' }

    const verification = verify(req as never, undefined as never)
    req.destroy(new Error('read failed'))

    await expect(verification).rejects.toMatchObject({
      type: ResponseType.InvalidRequest,
      message: 'Failed to process unexpected request body',
      cause: expect.objectContaining({ message: 'read failed' }),
    })
  })
})

for (const buildServer of [buildMethodLexicons, buildAddLexicons]) {
  const it = test
    .extend(
      'url',
      { scope: 'file' },
      serveFixture(() =>
        buildServer(LEXICONS, handlers, {
          payload: {
            blobLimit: BLOB_LIMIT,
          },
        }),
      ),
    )
    .extend(
      'client',
      { scope: 'file' },
      ({ url }) => new XrpcClient(url, LEXICONS),
    )
    .extend(
      'nestedUrl',
      { scope: 'file' },
      serveFixture(() =>
        buildServer(NESTED_LEXICONS, nestedHandlers, {
          validateResponse: false,
        }),
      ),
    )

  describe(buildServer, () => {
    it('io.example.validationTest', async ({ client }) => {
      const res = await client.call(
        'io.example.validationTest',
        {},
        { foo: 'hello', bar: 123 },
      )
      expect(res.success).toBe(true)
      expect(res.data.foo).toBe('hello')
      expect(res.data.bar).toBe(123)
    })

    it('requires content-type when body is expected', async ({ client }) => {
      await expect(
        client.call('io.example.validationTest', {}),
      ).rejects.toMatchObject({
        message: 'Request encoding (Content-Type) required but not provided',
      })
    })

    it('allows an empty chunked body when no input is expected', async ({
      url,
    }) => {
      const response = await sendChunkedRequest(
        `${url}/xrpc/io.example.noInput`,
      )

      expect(response.statusCode).toBe(200)
      expect(response.body).toBe('')
    })

    it('rejects a non-empty chunked body when no input is expected', async ({
      url,
    }) => {
      const response = await sendChunkedRequest(
        `${url}/xrpc/io.example.noInput`,
        'unexpected',
      )

      expect(response.statusCode).toBe(400)
      expect(JSON.parse(response.body)).toMatchObject({
        error: 'InvalidRequest',
        message: 'A request body was provided when none was expected',
      })
    })

    it('validates required input properties', async ({ client }) => {
      await expect(
        client.call('io.example.validationTest', {}, {}),
      ).rejects.toMatchObject({
        error: 'InvalidRequest',
        message: expect.stringContaining('foo'),
      })
    })
    // @NOTE lexicon-based methods validate datetimes leniently (see
    // @atproto/lexicon's "datetime" format validator)
    it.runIf(buildServer === buildAddLexicons)(
      'validates input formats strictly by default',
      async ({ url }) => {
        // A datetime without a timezone only passes lenient (non-strict)
        // validation. The client is bypassed so that it can't reject it first.
        const res = await fetch(`${url}/xrpc/io.example.validationTest`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ foo: 'hello', date: '1985-04-12T23:20:50' }),
        })
        expect(res.status).toBe(400)
        await expect(res.json()).resolves.toMatchObject({
          error: 'InvalidRequest',
          message: expect.stringContaining('date'),
        })
      },
    )
    it('validates input property types', async ({ client }) => {
      await expect(
        client.call('io.example.validationTest', {}, { foo: 123 }),
      ).rejects.toMatchObject({
        error: 'InvalidRequest',
        message: expect.stringContaining('foo'),
      })
    })
    it('rejects invalid encoding for object data', async ({ client }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          { foo: 'hello', bar: 123 },
          { encoding: 'image/jpeg' },
        ),
      ).rejects.toMatchObject({
        message: `Unable to encode object as image/jpeg data`,
      })
    })
    it('rejects image/jpeg content-type for json schema', async ({
      client,
    }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          // Does not need to be a valid jpeg
          new Blob([randomBytes(123)], { type: 'image/jpeg' }),
        ),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): image/jpeg`,
      })
    })
    it('rejects multipart/form-data content-type for json schema', async ({
      client,
    }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          (() => {
            const formData = new FormData()
            formData.append('foo', 'bar')
            return formData
          })(),
        ),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): multipart/form-data`,
      })
    })
    it('rejects application/x-www-form-urlencoded content-type for json schema', async ({
      client,
    }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          new URLSearchParams([['foo', 'bar']]),
        ),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): application/x-www-form-urlencoded`,
      })
    })
    it('rejects application/octet-stream blob for json schema', async ({
      client,
    }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          new Blob([new Uint8Array([1])]),
        ),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): application/octet-stream`,
      })
    })
    it('rejects application/octet-stream readable stream for json schema', async ({
      client,
    }) => {
      await expect(
        client.call(
          'io.example.validationTest',
          {},
          new ReadableStream({
            pull(ctrl) {
              ctrl.enqueue(new Uint8Array([1]))
              ctrl.close()
            },
          }),
        ),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): application/octet-stream`,
      })
    })
    it('rejects application/octet-stream uint8array for json schema', async ({
      client,
    }) => {
      await expect(
        client.call('io.example.validationTest', {}, new Uint8Array([1])),
      ).rejects.toMatchObject({
        message: `Wrong request encoding (Content-Type): application/octet-stream`,
      })
    })

    it('validation errors on procedures include details in logs', async ({
      client,
    }) => {
      // 500 responses don't include details, so we nab details from the logger.
      using spy = vi.spyOn(logger, 'error')

      await expect(client.call('io.example.validationTestTwo')).rejects.toThrow(
        'Internal Server Error',
      )

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          err: expect.objectContaining({
            message: expect.stringContaining('foo'),
          }),
        }),
        expect.stringContaining('InternalServerError error'),
      )
    })

    it('supports ArrayBuffers', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const bytesResponse = await client.call(
        'io.example.blobTest',
        {},
        bytes,
        {
          encoding: 'application/octet-stream',
        },
      )
      expect(bytesResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports empty payload on procedues with encoding', async ({
      client,
    }) => {
      const bytes = new Uint8Array(0)
      const expectedCid = await cidForCbor(bytes)
      const bytesResponse = await client.call('io.example.blobTest', {}, bytes)
      expect(bytesResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports upload of empty txt file', async ({ client }) => {
      const txtFile = new Blob([], { type: 'text/plain' })
      const expectedCid = await cidForCbor(await txtFile.arrayBuffer())
      const fileResponse = await client.call('io.example.blobTest', {}, txtFile)
      expect(fileResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports upload of json data', async ({ client }) => {
      const jsonFile = new Blob(
        [Buffer.from(`{"foo":"bar","baz":[3, null]}`)],
        {
          type: 'application/json',
        },
      )
      const expectedCid = await cidForCbor(await jsonFile.arrayBuffer())
      const fileResponse = await client.call(
        'io.example.blobTest',
        {},
        jsonFile,
      )
      expect(fileResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports ArrayBufferView', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const bufferResponse = await client.call(
        'io.example.blobTest',
        {},
        Buffer.from(bytes),
      )
      expect(bufferResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports Blob', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const blobResponse = await client.call(
        'io.example.blobTest',
        {},
        new Blob([bytes], { type: 'application/octet-stream' }),
      )
      expect(blobResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports Blob without explicit type', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const blobResponse = await client.call(
        'io.example.blobTest',
        {},
        new Blob([bytes]),
      )
      expect(blobResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports ReadableStream', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const streamResponse = await client.call(
        'io.example.blobTest',
        {},
        // ReadableStream.from not available in node < 20
        new ReadableStream({
          pull(ctrl) {
            ctrl.enqueue(bytes)
            ctrl.close()
          },
        }),
      )
      expect(streamResponse.data.cid).toEqual(expectedCid.toString())
    })

    it('supports blob uploads', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call('io.example.blobTest', {}, bytes, {
        encoding: 'application/octet-stream',
      })
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it(`supports identity encoding`, async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call('io.example.blobTest', {}, bytes, {
        encoding: 'application/octet-stream',
        headers: { 'content-encoding': 'identity' },
      })
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it('supports gzip encoding', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call(
        'io.example.blobTest',
        {},
        gzipSync(bytes),
        {
          encoding: 'application/octet-stream',
          headers: {
            'content-encoding': 'gzip',
          },
        },
      )
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it('supports deflate encoding', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call(
        'io.example.blobTest',
        {},
        deflateSync(bytes),
        {
          encoding: 'application/octet-stream',
          headers: {
            'content-encoding': 'deflate',
          },
        },
      )
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it('supports br encoding', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call(
        'io.example.blobTest',
        {},
        brotliCompressSync(bytes),
        {
          encoding: 'application/octet-stream',
          headers: {
            'content-encoding': 'br',
          },
        },
      )
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it('supports multiple encodings', async ({ client }) => {
      const bytes = randomBytes(1024)
      const expectedCid = await cidForCbor(bytes)

      const { data } = await client.call(
        'io.example.blobTest',
        {},
        brotliCompressSync(deflateSync(gzipSync(bytes))),
        {
          encoding: 'application/octet-stream',
          headers: {
            'content-encoding':
              'gzip, identity, deflate, identity, br, identity',
          },
        },
      )
      expect(data.cid).toEqual(expectedCid.toString())
    })

    it('fails gracefully on invalid encodings', async ({ client }) => {
      const bytes = randomBytes(1024)

      const promise = client.call(
        'io.example.blobTest',
        {},
        brotliCompressSync(bytes),
        {
          encoding: 'application/octet-stream',
          headers: {
            'content-encoding': 'gzip',
          },
        },
      )

      await expect(promise).rejects.toThrow('unable to read input')
    })

    it('supports empty payload', async ({ client }) => {
      const bytes = new Uint8Array(0)
      const expectedCid = await cidForCbor(bytes)

      // Using "undefined" as body to avoid encoding as lexicon { $bytes: "<base64>" }
      const result = await client.call('io.example.blobTest', {}, bytes, {
        encoding: 'text/plain',
      })

      expect(result.data.cid).toEqual(expectedCid.toString())
    })

    it('supports max blob size (based on content-length)', async ({
      client,
    }) => {
      const bytes = randomBytes(BLOB_LIMIT + 1)

      // Exactly the number of allowed bytes
      await client.call('io.example.blobTest', {}, bytes.slice(0, BLOB_LIMIT), {
        encoding: 'application/octet-stream',
      })

      // Over the number of allowed bytes
      const promise = client.call('io.example.blobTest', {}, bytes, {
        encoding: 'application/octet-stream',
      })

      await expect(promise).rejects.toThrow('request entity too large')
    })

    it('supports max blob size (missing content-length)', async ({
      client,
    }) => {
      // We stream bytes in these tests so that content-length isn't included.
      const bytes = randomBytes(BLOB_LIMIT + 1)

      // Exactly the number of allowed bytes
      await client.call(
        'io.example.blobTest',
        {},
        bytesToReadableStream(bytes.slice(0, BLOB_LIMIT)),
        {
          encoding: 'application/octet-stream',
        },
      )

      // Over the number of allowed bytes.
      const promise = client.call(
        'io.example.blobTest',
        {},
        bytesToReadableStream(bytes),
        {
          encoding: 'application/octet-stream',
        },
      )

      await expect(promise).rejects.toThrow('request entity too large')
    })

    it('requires any parsable Content-Type for blob uploads', async ({
      client,
    }) => {
      // not a real mimetype, but correct syntax
      await client.call('io.example.blobTest', {}, randomBytes(BLOB_LIMIT), {
        encoding: 'some/thing',
      })
    })

    it('errors on an empty Content-type on blob upload', async ({ url }) => {
      // empty mimetype, but correct syntax
      const res = await fetch(`${url}/xrpc/io.example.blobTest`, {
        method: 'post',
        headers: { 'Content-Type': '' },
        body: randomBytes(BLOB_LIMIT),
        // @ts-ignore see note in @atproto/xrpc/client.ts
        duplex: 'half',
      })
      const resBody = await res.json()
      const status = res.status
      expect(status).toBe(400)
      expect(resBody).toMatchObject({
        error: 'InvalidRequest',
        message: 'Request encoding (Content-Type) required but not provided',
      })
    })

    it('handles deeply nested output', async ({ nestedUrl }) => {
      // @NOTE not using a client to avoid any potential issues with JSON
      // processing in the client.
      const res = await fetch(
        `${nestedUrl}/xrpc/io.example.deeplyNestedStructure`,
        {
          method: 'post',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        },
      )

      const json = await res.json()
      if (!res.ok) {
        console.error('Response not OK:', res.status, json)
      }
      expect(res.ok).toBe(true)
      let { nested } = json.value
      for (let i = 0; i < 4000; i++) {
        assert(Array.isArray(nested))
        nested = nested[0]
      }
    })
  })
}

function sendChunkedRequest(url: string, body?: string) {
  return new Promise<{ body: string; statusCode: number }>(
    (resolve, reject) => {
      const req = request(
        url,
        {
          method: 'POST',
          headers: { 'transfer-encoding': 'chunked' },
        },
        (res) => {
          res.setEncoding('utf8')
          let responseBody = ''
          res.on('data', (chunk) => (responseBody += chunk))
          res.on('error', reject)
          res.on('end', () => {
            resolve({ body: responseBody, statusCode: res.statusCode ?? 0 })
          })
        },
      )

      req.on('error', reject)
      if (body !== undefined) req.write(body)
      req.end()
    },
  )
}

const bytesToReadableStream = (bytes: Uint8Array): ReadableStream => {
  // not using ReadableStream.from(), which lacks support in some contexts including nodejs v18.
  return new ReadableStream({
    pull(ctrl) {
      ctrl.enqueue(bytes)
      ctrl.close()
    },
  })
}

async function consumeInput(
  input: Readable | string | object,
): Promise<Buffer> {
  if (Buffer.isBuffer(input)) {
    return input
  }
  if (typeof input === 'string') {
    return Buffer.from(input)
  }
  if (input instanceof Readable) {
    try {
      return Buffer.concat(await input.toArray())
    } catch (err) {
      if (err instanceof xrpcServer.XRPCError) {
        throw err
      } else {
        throw new xrpcServer.XRPCError(
          ResponseType.InvalidRequest,
          'unable to read input',
        )
      }
    }
  }
  throw new Error('Invalid input')
}
