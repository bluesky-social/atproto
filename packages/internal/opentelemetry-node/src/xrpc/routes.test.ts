import { describe, expect, it } from 'vitest'
import { getGenericXrpcRoute } from './routes.js'

describe(getGenericXrpcRoute, () => {
  it.each([
    ['/xrpc/com.example.method', '/xrpc/:nsid'],
    ['/xrpc/com.example.method?foo=bar', '/xrpc/:nsid'],
    ['/xrpc/Com.Example.method/', '/xrpc/:nsid'],
    ['/xrpc/_health', '/xrpc/_health'],
    ['/xrpc/_health/', '/xrpc/_health'],
    ['/xrpc/_health?verbose', '/xrpc/_health'],
    ['/xrpc/_health/?verbose', '/xrpc/_health'],
    ['/xrpc/_healthz', undefined],
    ['/xrpc/', undefined],
    ['/xrpc/a/b', undefined],
    ['/some/raw/path', undefined],
    [undefined, undefined],
  ])('%s → %s', (url, route) => {
    expect(getGenericXrpcRoute(url)).toBe(route)
  })
})
