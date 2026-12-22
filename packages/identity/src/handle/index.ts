import * as dns from 'node:dns/promises'
import type { Fetch } from '@atproto-labs/fetch-node'
import { type CreateDefaultFetchOptions, createDefaultFetch } from '../fetch.js'

const SUBDOMAIN = '_atproto'
const PREFIX = 'did='

export type { Fetch }

export type HandleResolverOpts = CreateDefaultFetchOptions & {
  /**
   * Used for the handle well-known endpoint. Defaults to an SSRF-protected
   * fetch built on `fetch`, closed when the resolver is disposed of. A
   * supplied fetch is used as is: pass `globalThis.fetch` to opt out.
   */
  safeFetch?: Fetch<any>
  timeout?: number
  backupNameservers?: string[]
}

export class HandleResolver implements AsyncDisposable {
  readonly destroy?: () => Promise<void>
  public timeout: number
  private safeFetch: Fetch
  private backupNameservers: string[] | undefined
  private backupNameserverIps: string[] | undefined

  constructor(opts: HandleResolverOpts = {}) {
    this.timeout = opts.timeout ?? 3000
    this.backupNameservers = opts.backupNameservers

    // @NOTE Not wrapped with bindFetch: that would normalize (url, init) into a
    // Request, and createSafeFetch's explicit-redirect check rejects a Request
    // carrying redirect: 'follow' with no init.
    if (opts.safeFetch) {
      this.safeFetch = opts.safeFetch
    } else {
      const safeFetchLocal = createDefaultFetch(opts)
      this.safeFetch = safeFetchLocal
      this.destroy = safeFetchLocal.destroy.bind(safeFetchLocal)
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    return this.destroy?.()
  }

  async resolve(handle: string): Promise<string | undefined> {
    const dnsPromise = this.resolveDns(handle)
    const httpAbort = new AbortController()
    const httpPromise = this.resolveHttp(handle, httpAbort.signal).catch(
      () => undefined,
    )

    const dnsRes = await dnsPromise
    if (dnsRes) {
      httpAbort.abort()
      return dnsRes
    }
    const res = await httpPromise
    if (res) {
      return res
    }
    return this.resolveDnsBackup(handle)
  }

  async resolveDns(handle: string): Promise<string | undefined> {
    let chunkedResults: string[][]
    try {
      chunkedResults = await dns.resolveTxt(`${SUBDOMAIN}.${handle}`)
    } catch (err) {
      return undefined
    }
    return this.parseDnsResult(chunkedResults)
  }

  async resolveHttp(
    handle: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const url = new URL('/.well-known/atproto-did', `https://${handle}`)
    try {
      const timeoutSignal = AbortSignal.timeout(this.timeout)
      const res = await this.safeFetch.call(null, url, {
        redirect: 'follow',
        signal: signal
          ? AbortSignal.any([signal, timeoutSignal])
          : timeoutSignal,
      })
      const did = (await res.text()).split('\n')[0].trim()
      if (typeof did === 'string' && did.startsWith('did:')) {
        return did
      }
      return undefined
    } catch (err) {
      return undefined
    }
  }

  async resolveDnsBackup(handle: string): Promise<string | undefined> {
    let chunkedResults: string[][]
    try {
      const backupIps = await this.getBackupNameserverIps()
      if (!backupIps || backupIps.length < 1) return undefined
      const resolver = new dns.Resolver()
      resolver.setServers(backupIps)
      chunkedResults = await resolver.resolveTxt(`${SUBDOMAIN}.${handle}`)
    } catch (err) {
      return undefined
    }
    return this.parseDnsResult(chunkedResults)
  }

  parseDnsResult(chunkedResults: string[][]): string | undefined {
    const results = chunkedResults.map((chunks) => chunks.join(''))
    const found = results.filter((i) => i.startsWith(PREFIX))
    if (found.length !== 1) {
      return undefined
    }
    return found[0].slice(PREFIX.length)
  }

  private async getBackupNameserverIps(): Promise<string[] | undefined> {
    if (!this.backupNameservers) {
      return undefined
    } else if (!this.backupNameserverIps) {
      const responses = await Promise.allSettled(
        this.backupNameservers.map((h) => dns.lookup(h)),
      )
      for (const res of responses) {
        if (res.status === 'fulfilled') {
          this.backupNameserverIps ??= []
          this.backupNameserverIps.push(res.value.address)
        }
      }
    }
    return this.backupNameserverIps
  }
}
