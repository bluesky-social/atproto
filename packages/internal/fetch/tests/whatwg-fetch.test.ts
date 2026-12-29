/**
 * Ensures that the utilities of this package run in Expo (and React Native)
 * apps, whose `Headers`, `Request` and `Response` globals come from the
 * whatwg-fetch polyfill rather than from the platform. Where such a global
 * can't do what a utility needs (e.g. a `Response` built from a stream), the
 * utility may do less than it does elsewhere, but must not break the request.
 */

import { createRequire } from 'node:module'
import { assert, describe, expect, it as base, vi } from 'vitest'

/**
 * React Native installs whatwg-fetch's `Headers`, `Request` and `Response` as
 * globals (react-native/Libraries/Network/fetch.js), loaded through its `main`
 * entry, as here. Its `Response` keeps any body it can't read as text (a
 * `ReadableStream` included) as the string `"[object ReadableStream]"`, and has
 * no `body` property.
 */
/**
 * React Native's `FileReader` (react-native/Libraries/Blob/FileReader.js),
 * which whatwg-fetch needs (and looks for when loaded) to read a body as a
 * `Blob` or an `ArrayBuffer`. Node.js has none.
 */
class ReactNativeFileReader {
  result: unknown = null
  error: unknown = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  readAsText(blob: Blob) {
    this.#read(blob.text())
  }

  readAsArrayBuffer(blob: Blob) {
    this.#read(blob.arrayBuffer())
  }

  #read(result: Promise<unknown>) {
    result.then(
      (value) => {
        this.result = value
        this.onload?.()
      },
      (err: unknown) => {
        this.error = err
        this.onerror?.()
      },
    )
  }
}

vi.stubGlobal('FileReader', ReactNativeFileReader)
const whatwg = createRequire(import.meta.url)('whatwg-fetch') as {
  Headers: typeof Headers
  Request: typeof Request
  Response: typeof Response
}
vi.unstubAllGlobals()

/** whatwg-fetch's `Request` keeps its body in these (fetch.umd.js:231-264) */
type WhatwgRequest = Request & {
  _bodyInit?: BodyInit | null
  _noBody?: boolean
}

const NativeResponse = globalThis.Response
const NativeReadableStream = globalThis.ReadableStream

const encoder = new TextEncoder()

/** What a request sent */
type Sent = {
  url: string
  method: string
  headers: Record<string, string>
  body: string | null
  /** Only with expo/fetch: whatwg-fetch's always follows redirects (XHR) */
  redirect?: RequestRedirect
}

type Responder = (
  signal: AbortSignal | undefined,
  sent: Sent,
) => Promise<Response>

/**
 * What expo/fetch sends for `fetch(input, init)`: it reads each part of the
 * request from `init`, then from `input` when it is a `Request`, as
 * expo/src/winter/fetch/fetch.ts does (the body of a whatwg-fetch `Request`
 * from its hidden `_bodyInit`, whether used or not).
 */
function sentByExpo(input: string | URL | Request, init?: RequestInit): Sent {
  const request =
    input instanceof whatwg.Request ? (input as WhatwgRequest) : undefined
  const body =
    init?.body ?? (request && !request._noBody ? request._bodyInit : null)
  return {
    url: String(request ? request.url : input),
    method: init?.method ?? request?.method ?? 'GET',
    headers: Object.fromEntries(
      new whatwg.Headers(init?.headers ?? request?.headers),
    ),
    body: body == null ? null : String(body),
    redirect: init?.redirect ?? request?.redirect ?? 'follow',
  }
}

/** What whatwg-fetch's `fetch` sends for `request` */
async function sentByRn(request: Request): Promise<Sent> {
  return {
    url: request.url,
    method: request.method,
    headers: Object.fromEntries(request.headers),
    body: (request as WhatwgRequest)._noBody ? null : await request.text(),
  }
}

/**
 * A stand-in for `expo/fetch`, the global `fetch` of Expo apps
 * (expo/src/winter/runtime.native.ts) unless `EXPO_PUBLIC_USE_RN_FETCH` is set:
 * it reads `signal` the way expo/src/winter/fetch/fetch.ts does, and answers
 * with a body stream and whatwg-fetch `Headers`, like its `FetchResponse`.
 */
function expoFetch(respond: Responder) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const signal =
      init?.signal ?? (input instanceof whatwg.Request ? input.signal : null)
    const response = await respond(signal ?? undefined, sentByExpo(input, init))
    return Object.defineProperty(response, 'headers', {
      value: new whatwg.Headers(Array.from(response.headers)),
    })
  })
}

/**
 * A stand-in for whatwg-fetch's `fetch` (over XHR), the global `fetch` of React
 * Native outside of Expo, or with `EXPO_PUBLIC_USE_RN_FETCH`: it builds a
 * whatwg-fetch `Request` from its arguments, as that `fetch` does
 * (fetch.umd.js:534), and answers with a whatwg-fetch `Response` once the
 * whole body was received.
 */
function rnFetch(respond: Responder) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new whatwg.Request(input, init)
    const response = await respond(request.signal, await sentByRn(request))
    return new whatwg.Response(await response.text(), {
      status: response.status,
      statusText: response.statusText,
      headers: Array.from(response.headers),
    })
  })
}

function streamed(
  body: string,
  init?: ResponseInit,
): Responder & { stream: () => Response } {
  const stream = () =>
    new NativeResponse(
      new NativeReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(body))
          controller.close()
        },
      }),
      init,
    )
  return Object.assign(async () => stream(), { stream })
}

/** Never answers, unless its signal aborts, then rejects with the reason. */
const hanging: Responder = (signal) =>
  new Promise<Response>((_resolve, reject) => {
    if (signal?.aborted) reject(signal.reason)
    signal?.addEventListener('abort', () => reject(signal.reason))
  })

/** Answers the headers, then never ends the body. */
const hangingBody: Responder = async () =>
  new NativeResponse(new NativeReadableStream<Uint8Array>({ pull() {} }), {
    headers: { 'content-type': 'application/json' },
  })

/** Like {@link hangingBody}, with a spy on the cancellation of the body. */
function cancellable(): Responder & { cancel: () => void } {
  const cancel = vi.fn()
  const respond: Responder = async () =>
    new NativeResponse(
      new NativeReadableStream<Uint8Array>({ pull() {}, cancel }),
      { headers: { 'content-type': 'application/json' } },
    )
  return Object.assign(respond, { cancel })
}

const json = { 'content-type': 'application/json' }
const big = JSON.stringify({ padding: 'x'.repeat(2048) })

/** Answers with what the request sent, as JSON. */
const echo: Responder = async (_signal, sent) =>
  streamed(JSON.stringify(sent), { headers: json }).stream()

const url = 'https://bsky.test/xrpc/com.example.method'
const postInit = {
  method: 'POST',
  headers: json,
  body: '{"a":1}',
  redirect: 'error',
} satisfies RequestInit

/**
 * Installs the globals of a React Native app, then loads a fresh copy of this
 * package, whose classes extend the globals they find when loaded.
 */
async function loadInReactNative({
  streams,
}: {
  /** Whether `ReadableStream` and `TransformStream` exist once loaded */
  streams: boolean
}) {
  // As set by react-native/Libraries/Core/setUpNavigator.js
  vi.stubGlobal('navigator', { product: 'ReactNative' })
  vi.stubGlobal('FileReader', ReactNativeFileReader)
  vi.stubGlobal('Headers', whatwg.Headers)
  vi.stubGlobal('Request', whatwg.Request)
  vi.stubGlobal('Response', whatwg.Response)
  // Expo patches these in (expo/src/winter/AbortSignal.ts), React Native alone
  // does not: these helpers must not need them.
  vi.stubGlobal(
    'AbortSignal',
    Object.defineProperties(function () {}, {
      prototype: { value: AbortSignal.prototype },
      any: { value: undefined },
      timeout: { value: undefined },
    }),
  )
  vi.resetModules()
  const mod = await import('@atproto-labs/fetch')
  if (!streams) {
    vi.stubGlobal('TransformStream', undefined)
    vi.stubGlobal('ReadableStream', undefined)
  }
  return mod
}

/**
 * Each fixture installs the globals of a React Native app for one test, and
 * loads a fresh copy of this package against them.
 */
const it = base
  .extend('expo', async ({}, { onCleanup }) => {
    onCleanup(restoreGlobals)
    return loadInReactNative({ streams: true })
  })
  .extend('rn', async ({}, { onCleanup }) => {
    onCleanup(restoreGlobals)
    return loadInReactNative({ streams: false })
  })

function restoreGlobals() {
  vi.unstubAllGlobals()
  vi.resetModules()
}

type Mod = Awaited<ReturnType<typeof loadInReactNative>>

type RequestBuilder = (
  input: string | URL | Request,
  init?: RequestInit,
) => Request | Promise<Request>

/** The exports that build a `Request` from fetch arguments */
const requestBuilders: { note: string; build: (mod: Mod) => RequestBuilder }[] =
  [
    { note: 'asRequest', build: (mod) => mod.asRequest },
    {
      note: 'toRequestTransformer',
      build: (mod) => mod.toRequestTransformer((request: Request) => request),
    },
    {
      note: 'protocolCheckRequestTransform',
      build: (mod) => mod.protocolCheckRequestTransform({ 'https:': true }),
    },
    {
      note: 'explicitRedirectCheckRequestTransform',
      build: (mod) => mod.explicitRedirectCheckRequestTransform(),
    },
    {
      note: 'requireHostHeaderTransform',
      build: (mod) => mod.requireHostHeaderTransform(),
    },
    {
      note: 'forbiddenDomainNameRequestTransform',
      build: (mod) => mod.forbiddenDomainNameRequestTransform(),
    },
  ]

/** The request transforms that reject the url given, and their status */
const requestPolicies: {
  note: string
  build: (mod: Mod) => RequestBuilder
  url: string
  statusCode: number
}[] = [
  {
    note: 'protocolCheckRequestTransform',
    build: (mod) => mod.protocolCheckRequestTransform({ 'https:': true }),
    url: 'http://bsky.test/',
    statusCode: 400,
  },
  {
    note: 'requireHostHeaderTransform',
    build: (mod) => mod.requireHostHeaderTransform(),
    url: 'https://127.0.0.1/',
    statusCode: 400,
  },
  {
    note: 'forbiddenDomainNameRequestTransform',
    build: (mod) => mod.forbiddenDomainNameRequestTransform(),
    url: 'https://example.com/',
    statusCode: 403,
  },
]

type ResponseCheck = (mod: Mod) => ReturnType<Mod['fetchOkProcessor']>

/** The response checks that let a 200 JSON response through */
const passingChecks: { note: string; check: ResponseCheck }[] = [
  {
    note: 'cancelBodyOnError',
    check: (mod) => mod.cancelBodyOnError((response: Response) => response),
  },
  { note: 'fetchOkProcessor', check: (mod) => mod.fetchOkProcessor() },
  {
    note: 'fetchOkTransformer',
    check: (mod) => (response) => mod.fetchOkTransformer(response),
  },
  {
    note: 'fetchResponseMaxSizeChecker',
    check: (mod) => (response) =>
      mod.fetchResponseMaxSizeChecker(response, 1024),
  },
  {
    note: 'fetchTypeProcessor',
    check: (mod) => mod.fetchTypeProcessor('application/json'),
  },
  {
    note: 'fetchResponseTypeChecker',
    check: (mod) => (response) =>
      mod.fetchResponseTypeChecker(response, (t) => t === 'application/json'),
  },
]

/** The response checks that reject a response, and the error they reject with */
const failingChecks: {
  note: string
  check: ResponseCheck
  respond: Responder
  statusCode: number
  message: string
}[] = [
  {
    note: 'fetchOkProcessor',
    check: (mod) => mod.fetchOkProcessor(),
    respond: streamed('{"error":"invalid_request"}', {
      status: 400,
      headers: json,
    }),
    statusCode: 400,
    message: 'invalid_request',
  },
  {
    note: 'fetchOkTransformer',
    check: (mod) => (response) => mod.fetchOkTransformer(response),
    respond: streamed('no such thing', {
      status: 404,
      headers: { 'content-type': 'text/plain' },
    }),
    statusCode: 404,
    message: 'no such thing',
  },
  {
    note: 'fetchTypeProcessor',
    check: (mod) => mod.fetchTypeProcessor('text/html'),
    respond: streamed('{}', { headers: json }),
    statusCode: 502,
    message: 'Unexpected response Content-Type (application/json)',
  },
]

/** The exports that parse a JSON response */
const jsonParsers: {
  note: string
  parse: (mod: Mod) => ReturnType<Mod['fetchJsonProcessor']>
}[] = [
  { note: 'fetchJsonProcessor', parse: (mod) => mod.fetchJsonProcessor() },
  {
    note: 'fetchResponseJsonTransformer',
    parse: (mod) => mod.fetchResponseJsonTransformer,
  },
]

describe('whatwg-fetch Response', () => {
  it('does not read a body stream', async () => {
    const response = new whatwg.Response(streamed('{}').stream().body)

    expect('body' in response).toBe(false)
    await expect(response.text()).resolves.toBe('[object ReadableStream]')
  })
})

describe('with expo/fetch and whatwg-fetch globals', () => {
  describe('createTimedFetch', () => {
    it('returns a readable response', async ({ expo: mod }) => {
      const fetch = mod.createTimedFetch(60e3, expoFetch(streamed('{"a":1}')))
      const response = await fetch('https://example.com', { redirect: 'error' })

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    // whatwg-fetch's `Request` drops `redirect`, so it must reach the inner
    // fetch through `init`.
    it('forwards the request init', async ({ expo: mod }) => {
      const inner = expoFetch(streamed('{}'))
      const fetch = mod.createTimedFetch(60e3, inner)
      await fetch('https://example.com', { redirect: 'error' })

      expect(inner).toHaveBeenCalledWith(
        'https://example.com',
        expect.objectContaining({ redirect: 'error' }),
      )
    })

    it('returns a readable non-ok response', async ({ expo: mod }) => {
      const fetch = mod.createTimedFetch(
        60e3,
        expoFetch(streamed('not found', { status: 404 })),
      )
      const response = await fetch('https://example.com')

      expect(response.status).toBe(404)
      await expect(response.text()).resolves.toBe('not found')
    })

    it('returns a response with no body', async ({ expo: mod }) => {
      const fetch = mod.createTimedFetch(
        60e3,
        expoFetch(async () => new NativeResponse(null, { status: 204 })),
      )
      const response = await fetch('https://example.com')

      expect(response.status).toBe(204)
      await expect(response.text()).resolves.toBe('')
    })

    it('rejects when the headers take longer than the timeout', async ({
      expo: mod,
    }) => {
      const fetch = mod.createTimedFetch(10, expoFetch(hanging))

      await expect(fetch('https://example.com')).rejects.toMatchObject({
        name: 'TimeoutError',
      })
    })

    it('does not bound the time taken by the body', async ({ expo: mod }) => {
      const inner = expoFetch(hangingBody)
      const fetch = mod.createTimedFetch(10, inner)
      const response = await fetch('https://example.com')

      expect(response).toBe(await inner.mock.results[0]!.value)
    })
  })

  describe('fetchMaxSizeProcessor', () => {
    it('returns a readable response', async ({ expo: mod }) => {
      const response = await expoFetch(streamed('{"a":1}', { headers: json }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('returns a readable non-ok response', async ({ expo: mod }) => {
      const response = await expoFetch(streamed('gone', { status: 410 }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      expect(response.status).toBe(410)
      await expect(response.text()).resolves.toBe('gone')
    })

    it('returns a response with no body', async ({ expo: mod }) => {
      const response = await expoFetch(
        async () => new NativeResponse(null, { status: 204 }),
      )('https://example.com').then(mod.fetchMaxSizeProcessor(1024))

      expect(response.status).toBe(204)
    })

    it('rejects a Content-Length over the limit', async ({ expo: mod }) => {
      const respond = streamed(big, {
        headers: { ...json, 'content-length': String(big.length) },
      })

      await expect(
        expoFetch(respond)('https://example.com').then(
          mod.fetchMaxSizeProcessor(1024),
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof mod.FetchResponseError)
        expect(err.statusCode).toBe(502)
        expect(err.message).toBe('Response too large')
        return true
      })
    })

    it('does not bound a body with no Content-Length', async ({
      expo: mod,
    }) => {
      const response = await expoFetch(streamed(big, { headers: json }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      await expect(response.text()).resolves.toBe(big)
    })
  })

  describe('createTimedFetch with a Request', () => {
    it('rejects with the reason of the request signal', async ({
      expo: mod,
    }) => {
      const controller = new AbortController()
      const fetch = mod.createTimedFetch(60e3, expoFetch(hanging))
      const promise = fetch(
        new whatwg.Request(url, { signal: controller.signal }),
      )
      const reason = new Error('cancelled')
      controller.abort(reason)

      await expect(promise).rejects.toBe(reason)
    })
  })

  describe('bindFetch', () => {
    it('returns a readable response', async ({ expo: mod }) => {
      const fetch = mod.bindFetch(expoFetch(streamed('{"a":1}')))
      const response = await fetch(url)

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('sends the method, headers and body', async ({ expo: mod }) => {
      const response = await mod.bindFetch(expoFetch(echo))(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        url,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      })
    })

    it('sends the redirect mode', async ({ expo: mod }) => {
      const response = await mod.bindFetch(expoFetch(echo))(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        redirect: 'error',
      })
    })

    it('rejects with a FetchRequestError carrying the request', async ({
      expo: mod,
    }) => {
      const fetch = mod.bindFetch(async () => {
        throw new TypeError('Network request failed')
      })

      await expect(fetch(url)).rejects.toSatisfy((err) => {
        assert(err instanceof mod.FetchRequestError)
        expect(err).toBeInstanceOf(mod.FetchError)
        expect(err.statusCode).toBe(500)
        expect(err.message).toBe('Network request failed')
        expect(err.request).toBeInstanceOf(whatwg.Request)
        expect(err.request.url).toBe(url)
        return true
      })
    })
  })

  describe('loggedFetch', () => {
    it('logs the request and the response, and returns it readable', async ({
      expo: mod,
    }) => {
      using info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const fetch = mod.loggedFetch({
        fetch: expoFetch(streamed('{"a":1}', { headers: json })),
      })
      const response = await fetch(url)

      await expect(response.json()).resolves.toEqual({ a: 1 })
      expect(info).toHaveBeenCalledTimes(2)
      expect(info.mock.calls[0]![0]).toMatch(`> GET ${url}`)
      expect(info.mock.calls[1]![0]).toMatch(/^< HTTP\/1\.1 200 .*\{"a":1\}/s)
    })

    it('sends the request body', async ({ expo: mod }) => {
      using _info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const fetch = mod.loggedFetch({ fetch: expoFetch(echo) })
      const response = await fetch(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        method: 'POST',
        body: '{"a":1}',
      })
    })

    it('sends the redirect mode', async ({ expo: mod }) => {
      using _info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const fetch = mod.loggedFetch({ fetch: expoFetch(echo) })
      const response = await fetch(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        redirect: 'error',
      })
    })
  })

  describe('getSafeFetch', () => {
    it('defaults to the global fetch', async ({ expo: mod }) => {
      vi.stubGlobal('fetch', expoFetch(streamed('{"a":1}')))
      const fetch = mod.getSafeFetch()
      const response = await fetch(url)

      expect(fetch).toBe(globalThis.fetch)
      await expect(response.json()).resolves.toEqual({ a: 1 })
    })
  })

  describe('request transforms', () => {
    it.for(requestBuilders)(
      '$note builds a Request with the url, method, headers, body and signal',
      async ({ build }, { expo: mod }) => {
        const { signal } = new AbortController()
        const request = await build(mod)(url, { ...postInit, signal })

        expect(request).toBeInstanceOf(whatwg.Request)
        expect(request).toMatchObject({ url, method: 'POST', signal })
        expect(request.headers.get('content-type')).toBe('application/json')
        await expect(request.text()).resolves.toBe('{"a":1}')
      },
    )

    it('asRequest keeps the redirect mode', ({ expo: mod }) => {
      expect(mod.asRequest(url, postInit).redirect).toBe('error')
    })

    it.for(requestPolicies)(
      '$note rejects with a FetchRequestError carrying the request',
      async ({ build, url, statusCode }, { expo: mod }) => {
        await expect(Promise.resolve(url).then(build(mod))).rejects.toSatisfy(
          (err) => {
            assert(err instanceof mod.FetchRequestError)
            expect(err.statusCode).toBe(statusCode)
            expect(err.request).toBeInstanceOf(whatwg.Request)
            expect(err.request.url).toBe(url)
            return true
          },
        )
      },
    )

    // whatwg-fetch's `Request` has no `redirect`, so the default "follow"
    // can't be told apart from an explicit mode.
    it('explicitRedirectCheckRequestTransform lets a request with no redirect mode through', async ({
      expo: mod,
    }) => {
      const check = mod.explicitRedirectCheckRequestTransform()

      expect(check(new whatwg.Request(url))).toBeInstanceOf(whatwg.Request)
    })
  })

  describe('extractUrl', () => {
    it('reads the url of a Request', ({ expo: mod }) => {
      expect(mod.extractUrl(new whatwg.Request(url))).toEqual(new URL(url))
    })
  })

  describe('response checks', () => {
    it.for(passingChecks)(
      '$note returns a readable response',
      async ({ check }, { expo: mod }) => {
        const response = await expoFetch(
          streamed('{"a":1}', { headers: json }),
        )(url).then(check(mod))

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/json')
        await expect(response.json()).resolves.toEqual({ a: 1 })
      },
    )

    it.for(failingChecks)(
      '$note rejects with a FetchResponseError',
      async ({ check, respond, statusCode, message }, { expo: mod }) => {
        await expect(
          expoFetch(respond)(url).then(check(mod)),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof mod.FetchResponseError)
          expect(err).toBeInstanceOf(mod.FetchError)
          expect(err.statusCode).toBe(statusCode)
          expect(err.message).toBe(message)
          return true
        })
      },
    )

    it('reads the Content-Type and Content-Length', async ({ expo: mod }) => {
      const response = await expoFetch(
        streamed('{}', {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': '2',
          },
        }),
      )(url)

      expect(mod.extractMime(response)).toBe('application/json')
      expect(mod.extractLength(response)).toBe(2)
      expect(mod.checkLength(response, 2)).toBe(2)
    })
  })

  describe('JSON parsing', () => {
    it.for(jsonParsers)(
      '$note parses a JSON body',
      async ({ parse }, { expo: mod }) => {
        const result = await expoFetch(streamed('{"a":1}', { headers: json }))(
          url,
        ).then(parse(mod))

        expect(result.json).toEqual({ a: 1 })
        expect(result.response.status).toBe(200)
      },
    )
  })

  describe('peekJson', () => {
    it('parses the body and leaves the response readable', async ({
      expo: mod,
    }) => {
      const response = await expoFetch(streamed('{"a":1}', { headers: json }))(
        url,
      )

      await expect(mod.peekJson(response, 1024)).resolves.toEqual({ a: 1 })
      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('rejects a body over maxSize', async ({ expo: mod }) => {
      const response = await expoFetch(streamed(big, { headers: json }))(url)

      await expect(mod.peekJson(response, 1024)).rejects.toThrow(
        'Response too large',
      )
    })
  })

  describe('cancelBody', () => {
    it('cancels the body stream', async ({ expo: mod }) => {
      const respond = cancellable()
      const response = await expoFetch(respond)(url)
      await mod.cancelBody(response)

      expect(respond.cancel).toHaveBeenCalledOnce()
    })
  })

  describe('cancelBodyOnError', () => {
    it('cancels the body stream when the transformer throws', async ({
      expo: mod,
    }) => {
      const respond = cancellable()
      const error = new Error('nope')
      const transform = mod.cancelBodyOnError(() => {
        throw error
      })

      await expect(expoFetch(respond)(url).then(transform)).rejects.toBe(error)
      expect(respond.cancel).toHaveBeenCalledOnce()
    })
  })
})

describe('with whatwg-fetch over XHR, and no stream globals', () => {
  describe('createTimedFetch', () => {
    it('returns a readable response', async ({ rn: mod }) => {
      const fetch = mod.createTimedFetch(60e3, rnFetch(streamed('{"a":1}')))
      const response = await fetch('https://example.com')

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('returns a readable non-ok response', async ({ rn: mod }) => {
      const fetch = mod.createTimedFetch(
        60e3,
        rnFetch(streamed('not found', { status: 404 })),
      )
      const response = await fetch('https://example.com')

      expect(response.status).toBe(404)
      await expect(response.text()).resolves.toBe('not found')
    })

    it('rejects when the response takes longer than the timeout', async ({
      rn: mod,
    }) => {
      const fetch = mod.createTimedFetch(10, rnFetch(hanging))

      await expect(fetch('https://example.com')).rejects.toMatchObject({
        name: 'TimeoutError',
      })
    })
  })

  describe('fetchMaxSizeProcessor', () => {
    it('returns a readable response', async ({ rn: mod }) => {
      const response = await rnFetch(streamed('{"a":1}', { headers: json }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('returns a readable non-ok response', async ({ rn: mod }) => {
      const response = await rnFetch(streamed('gone', { status: 410 }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      expect(response.status).toBe(410)
      await expect(response.text()).resolves.toBe('gone')
    })

    it('rejects a Content-Length over the limit', async ({ rn: mod }) => {
      const respond = streamed(big, {
        headers: { ...json, 'content-length': String(big.length) },
      })

      await expect(
        rnFetch(respond)('https://example.com').then(
          mod.fetchMaxSizeProcessor(1024),
        ),
      ).rejects.toThrow('Response too large')
    })

    it('does not bound a body with no Content-Length', async ({ rn: mod }) => {
      const response = await rnFetch(streamed(big, { headers: json }))(
        'https://example.com',
      ).then(mod.fetchMaxSizeProcessor(1024))

      await expect(response.text()).resolves.toBe(big)
    })
  })

  describe('createTimedFetch with a Request', () => {
    it('rejects with the reason of the request signal', async ({ rn: mod }) => {
      const controller = new AbortController()
      const fetch = mod.createTimedFetch(60e3, rnFetch(hanging))
      const promise = fetch(
        new whatwg.Request(url, { signal: controller.signal }),
      )
      const reason = new Error('cancelled')
      controller.abort(reason)

      await expect(promise).rejects.toBe(reason)
    })
  })

  describe('bindFetch', () => {
    it('returns a readable response', async ({ rn: mod }) => {
      const fetch = mod.bindFetch(rnFetch(streamed('{"a":1}')))
      const response = await fetch(url)

      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('sends the method, headers and body', async ({ rn: mod }) => {
      const response = await mod.bindFetch(rnFetch(echo))(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        url,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      })
    })

    it('rejects with a FetchRequestError carrying the request', async ({
      rn: mod,
    }) => {
      const fetch = mod.bindFetch(async () => {
        throw new TypeError('Network request failed')
      })

      await expect(fetch(url)).rejects.toSatisfy((err) => {
        assert(err instanceof mod.FetchRequestError)
        expect(err).toBeInstanceOf(mod.FetchError)
        expect(err.statusCode).toBe(500)
        expect(err.message).toBe('Network request failed')
        expect(err.request).toBeInstanceOf(whatwg.Request)
        expect(err.request.url).toBe(url)
        return true
      })
    })
  })

  describe('loggedFetch', () => {
    it('logs the request and the response, and returns it readable', async ({
      rn: mod,
    }) => {
      using info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const fetch = mod.loggedFetch({
        fetch: rnFetch(streamed('{"a":1}', { headers: json })),
      })
      const response = await fetch(url)

      await expect(response.json()).resolves.toEqual({ a: 1 })
      expect(info).toHaveBeenCalledTimes(2)
      expect(info.mock.calls[0]![0]).toMatch(`> GET ${url}`)
      expect(info.mock.calls[1]![0]).toMatch(/^< HTTP\/1\.1 200 /)
    })

    it('sends the request body', async ({ rn: mod }) => {
      using _info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const fetch = mod.loggedFetch({ fetch: rnFetch(echo) })
      const response = await fetch(url, postInit)

      await expect(response.json()).resolves.toMatchObject({
        method: 'POST',
        body: '{"a":1}',
      })
    })
  })

  describe('getSafeFetch', () => {
    it('defaults to the global fetch', async ({ rn: mod }) => {
      vi.stubGlobal('fetch', rnFetch(streamed('{"a":1}')))
      const fetch = mod.getSafeFetch()
      const response = await fetch(url)

      expect(fetch).toBe(globalThis.fetch)
      await expect(response.json()).resolves.toEqual({ a: 1 })
    })
  })

  describe('request transforms', () => {
    it.for(requestBuilders)(
      '$note builds a Request with the url, method, headers, body and signal',
      async ({ build }, { rn: mod }) => {
        const { signal } = new AbortController()
        const request = await build(mod)(url, { ...postInit, signal })

        expect(request).toBeInstanceOf(whatwg.Request)
        expect(request).toMatchObject({ url, method: 'POST', signal })
        expect(request.headers.get('content-type')).toBe('application/json')
        await expect(request.text()).resolves.toBe('{"a":1}')
      },
    )

    it.for(requestPolicies)(
      '$note rejects with a FetchRequestError carrying the request',
      async ({ build, url, statusCode }, { rn: mod }) => {
        await expect(Promise.resolve(url).then(build(mod))).rejects.toSatisfy(
          (err) => {
            assert(err instanceof mod.FetchRequestError)
            expect(err.statusCode).toBe(statusCode)
            expect(err.request).toBeInstanceOf(whatwg.Request)
            expect(err.request.url).toBe(url)
            return true
          },
        )
      },
    )
  })

  describe('extractUrl', () => {
    it('reads the url of a Request', ({ rn: mod }) => {
      expect(mod.extractUrl(new whatwg.Request(url))).toEqual(new URL(url))
    })
  })

  describe('response checks', () => {
    it.for(passingChecks)(
      '$note returns a readable response',
      async ({ check }, { rn: mod }) => {
        const response = await rnFetch(streamed('{"a":1}', { headers: json }))(
          url,
        ).then(check(mod))

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/json')
        await expect(response.json()).resolves.toEqual({ a: 1 })
      },
    )

    it.for(failingChecks)(
      '$note rejects with a FetchResponseError',
      async ({ check, respond, statusCode, message }, { rn: mod }) => {
        await expect(rnFetch(respond)(url).then(check(mod))).rejects.toSatisfy(
          (err) => {
            assert(err instanceof mod.FetchResponseError)
            expect(err).toBeInstanceOf(mod.FetchError)
            expect(err.statusCode).toBe(statusCode)
            expect(err.message).toBe(message)
            return true
          },
        )
      },
    )

    it('reads the Content-Type and Content-Length', async ({ rn: mod }) => {
      const response = await rnFetch(
        streamed('{}', {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': '2',
          },
        }),
      )(url)

      expect(mod.extractMime(response)).toBe('application/json')
      expect(mod.extractLength(response)).toBe(2)
      expect(mod.checkLength(response, 2)).toBe(2)
    })
  })

  describe('JSON parsing', () => {
    it.for(jsonParsers)(
      '$note parses a JSON body',
      async ({ parse }, { rn: mod }) => {
        const result = await rnFetch(streamed('{"a":1}', { headers: json }))(
          url,
        ).then(parse(mod))

        expect(result.json).toEqual({ a: 1 })
        expect(result.response.status).toBe(200)
      },
    )
  })

  describe('peekJson', () => {
    it('parses the body and leaves the response readable', async ({
      rn: mod,
    }) => {
      const response = await rnFetch(streamed('{"a":1}', { headers: json }))(
        url,
      )

      await expect(mod.peekJson(response, 1024)).resolves.toEqual({ a: 1 })
      await expect(response.json()).resolves.toEqual({ a: 1 })
    })

    it('does not bound a body with no Content-Length', async ({ rn: mod }) => {
      const response = await rnFetch(streamed(big, { headers: json }))(url)

      await expect(mod.peekJson(response, 1024)).resolves.toEqual(
        JSON.parse(big),
      )
    })
  })

  describe('cancelBody', () => {
    it('resolves for a response with no body stream', async ({ rn: mod }) => {
      const response = await rnFetch(streamed('{}'))(url)

      await expect(mod.cancelBody(response)).resolves.toBeUndefined()
    })
  })

  describe('cancelBodyOnError', () => {
    it('rejects with the error of the transformer', async ({ rn: mod }) => {
      const error = new Error('nope')
      const transform = mod.cancelBodyOnError(() => {
        throw error
      })

      await expect(rnFetch(streamed('{}'))(url).then(transform)).rejects.toBe(
        error,
      )
    })
  })
})
