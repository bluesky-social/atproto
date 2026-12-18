import { describe, expect, test } from 'vitest'
import { isXrpcMethodUrl } from './url.js'

describe(isXrpcMethodUrl, () => {
  test.each([
    { note: 'simple method', url: '/xrpc/com.example.foo' },
    {
      note: 'with query string',
      url: '/xrpc/com.example.foo?limit=10&cursor=abc',
    },
    { note: 'trailing slash', url: '/xrpc/com.example.foo/' },
    { note: 'trailing slash with query', url: '/xrpc/com.example.foo/?a=1' },
    { note: 'uppercase authority', url: '/xrpc/Com.Example.fooBar' },
    { note: 'shortest valid nsid', url: '/xrpc/a.b.c' },
  ])('$note', ({ url }) => {
    expect(isXrpcMethodUrl(url)).toBe(true)
  })

  test.each([
    { note: 'non-string input', url: undefined },
    { note: 'null input', url: null },
    { note: 'number input', url: 42 },
    { note: 'not an xrpc path', url: '/foo/bar' },
    { note: 'too short', url: '/xrpc/' },
    { note: 'health check (underscore)', url: '/xrpc/_health' },
    { note: 'leading dot', url: '/xrpc/.foo' },
    { note: 'double slash', url: '/xrpc//foo' },
    { note: 'immediate query', url: '/xrpc/?foo=bar' },
    { note: 'extra path segment', url: '/xrpc/com.example.foo/bar' },
    { note: 'no dot in method', url: '/xrpc/foobar' },
    { note: 'trailing dot', url: '/xrpc/com.example.' },
  ])('$note → false', ({ url }) => {
    expect(isXrpcMethodUrl(url)).toBe(false)
  })
})
