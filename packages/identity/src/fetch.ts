import { createSafeFetch } from '@atproto-labs/fetch-node'

export type CreateDefaultFetchOptions = {
  /**
   * The fetch the default safe fetch sends its requests with. It must pass on
   * the `dispatcher` of its `RequestInit`, as `globalThis.fetch` does: the
   * default safe fetch refuses the response to a request that did not go
   * through its dispatcher.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch
}

/**
 * Creates the SSRF-protected fetch the resolvers use when given no
 * `safeFetch`. Whoever creates it must dispose of it.
 */
export function createDefaultFetch(opts?: CreateDefaultFetchOptions) {
  return createSafeFetch({
    // Do not use spread to avoid accidentally overriding other options.
    fetch: opts?.fetch,

    // Reject IP-literal hosts: did:web:1.2.3.4, or a handle at a bare IP.
    allowIpHost: false,

    // Every call site in this package passes `redirect` explicitly, so a call
    // site that forgets should fail loudly rather than silently follow.
    allowImplicitRedirect: false,

    // The rest of the protection is inherited from createSafeFetch's
    // `ssrfProtection`-on defaults, each of which resolves to false here:
    //
    // - `allowHttp` is what refuses `did:web:localhost` — not `allowIpHost`
    //   above — and `web-resolver.ts`'s retained `localhost` → `http:`
    //   inference depends on it being the thing that blocks.
    // - `allowPrivateIps` installs the connect-time `createUnicastLookup`
    //   check over a `dns.Resolver` lookup, which catches a public-looking
    //   host that resolves to a private address.
    // - `allowCustomPort` refuses `did:web:example.com%3A3000`. Ports are a
    //   localhost testing affordance, and that already needs an injected fetch
    //   for `http:`.
    // - `forbiddenDomainNames` refuses hosts under example.com/.org/.net and
    //   googleusercontent.com.
    //
    // `timeout` (10s) and `responseMaxSize` (512kB) are inherited too; the 10s
    // is only a backstop, since the authoritative per-attempt bound is the
    // resolver's own `timeout`.
  })
}
