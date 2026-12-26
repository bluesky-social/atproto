import { lookup as dnsLookup } from 'node:dns'
import type { LookupFunction } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { stubResolvers } from './_stub-resolvers.test.js'
import {
  checkUnicastPolicy,
  createUnicastLookup,
  isUnicastIpHostname,
  unicastLookup,
} from './unicast.js'

vi.mock(import('node:dns'), async (importOriginal) => {
  const dns = await importOriginal()
  const lookup = ((hostname, options, callback) => {
    if (hostname === 'invalid.com') {
      setTimeout(callback, 0, null, '127.2.2.2', 4)
      return
    }

    if (hostname === 'valid.com') {
      setTimeout(callback, 0, null, '1.2.3.4', 4)
      return
    }

    // @ts-ignore
    return dns.lookup(hostname, options, callback)
  }) as typeof dns.lookup
  // `unicastLookup` reads `lookup` from the module object (default export)
  return { ...dns, lookup, default: { ...dns.default, lookup } }
})

describe(isUnicastIpHostname, () => {
  describe('IPv4', () => {
    it('should return true for unicast IP addresses', () => {
      expect(isUnicastIpHostname('1.1.1.1')).toBe(true)
      expect(isUnicastIpHostname('8.8.8.8')).toBe(true)
    })

    it('should return false for Multicast IP addresses', () => {
      // https://en.wikipedia.org/wiki/Multicast_address

      expect(isUnicastIpHostname('224.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('224.0.0.255')).toBe(false)
      expect(isUnicastIpHostname('224.0.1.0')).toBe(false)
      expect(isUnicastIpHostname('224.0.1.255')).toBe(false)
      expect(isUnicastIpHostname('224.0.2.0')).toBe(false)
      expect(isUnicastIpHostname('224.0.255.255')).toBe(false)
      expect(isUnicastIpHostname('224.1.0.0')).toBe(false)
      expect(isUnicastIpHostname('224.1.255.255')).toBe(false)
      expect(isUnicastIpHostname('224.2.0.0')).toBe(false)
      expect(isUnicastIpHostname('224.2.255.255')).toBe(false)
      expect(isUnicastIpHostname('224.3.0.0')).toBe(false)
      expect(isUnicastIpHostname('224.4.255.255')).toBe(false)
      expect(isUnicastIpHostname('224.5.0.0')).toBe(false)
      expect(isUnicastIpHostname('224.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('225.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('231.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('232.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('232.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('233.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('233.251.255.255')).toBe(false)
      expect(isUnicastIpHostname('233.252.0.0')).toBe(false)
      expect(isUnicastIpHostname('233.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('234.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('234.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('235.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('238.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('239.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('239.255.255.255')).toBe(false)
    })

    it('should return false for loopback IP addresses', () => {
      // https://en.wikipedia.org/wiki/Loopback

      expect(isUnicastIpHostname('127.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('127.0.0.1')).toBe(false)
      expect(isUnicastIpHostname('127.0.34.54')).toBe(false)
      expect(isUnicastIpHostname('127.255.255.255')).toBe(false)
    })

    it('should return false for private IP addresses', () => {
      // https://en.wikipedia.org/wiki/Private_network#Private_IPv4_address_spaces

      expect(isUnicastIpHostname('10.0.0.0')).toBe(false)
      expect(isUnicastIpHostname('10.255.255.255')).toBe(false)
      expect(isUnicastIpHostname('172.16.0.0')).toBe(false)
      expect(isUnicastIpHostname('172.16.0.1')).toBe(false)
      expect(isUnicastIpHostname('172.31.255.255')).toBe(false)
      expect(isUnicastIpHostname('192.168.0.0')).toBe(false)
      expect(isUnicastIpHostname('192.168.1.1')).toBe(false)
      expect(isUnicastIpHostname('192.168.255.255')).toBe(false)
    })
  })

  it('should return undefined for non-IP hostnames', () => {
    expect(isUnicastIpHostname('example.com')).toBeUndefined()
    expect(isUnicastIpHostname('localhost')).toBeUndefined()
  })
})

describe(checkUnicastPolicy, () => {
  // `unicastLookup` cannot cover these: NodeJS performs no DNS resolution for a
  // literal-IP host, so the connect-time guard is never invoked for one.
  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/',
    'http://[::1]/',
  ])('rejects the non-unicast literal ip in %s', (href) => {
    expect(checkUnicastPolicy(new URL(href))).toBe(
      'Hostname is a non-unicast address',
    )
  })

  it('allows a public literal ip', () => {
    expect(checkUnicastPolicy(new URL('http://1.1.1.1/'))).toBeUndefined()
  })

  it('defers a domain name to the connect-time lookup', () => {
    expect(checkUnicastPolicy(new URL('http://example.com/'))).toBeUndefined()
  })
})

describe(unicastLookup, () => {
  it('should reject hostnames that resolve to private IPs', async () => {
    await expect(
      new Promise((resolve, reject) => {
        unicastLookup('invalid.com', { all: true }, (err, address, family) => {
          if (err) {
            reject(err)
          } else {
            resolve({ address, family })
          }
        })
      }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')
  })

  it('should allow hostnames that resolve to public IPs', async () => {
    await expect(
      new Promise((resolve, reject) => {
        unicastLookup('valid.com', { all: true }, (err, address, family) => {
          if (err) {
            reject(err)
          } else {
            resolve({ address, family })
          }
        })
      }),
    ).resolves.toEqual({ address: '1.2.3.4', family: 4 })
  })
})

describe(createUnicastLookup, () => {
  it.each(['localhost', 'printer.local', 'example'])(
    'rejects %j, which is not a public domain, without a lookup',
    async (hostname) => {
      using lookup = staticLookup('1.2.3.4', 4)

      await expect(
        resolve(createUnicastLookup({ lookup }), hostname),
      ).rejects.toThrow('Hostname is not a public domain')
      expect(lookup).not.toHaveBeenCalled()
    },
  )

  // The mocked `dns.lookup` and the stubbed resolvers disagree on these
  // hostnames: which address is rejected tells which one resolved them.

  it('uses a dns.Resolver by default', async () => {
    using resolvers = stubResolvers({ 'valid.com': ['127.0.0.1'] })

    await expect(resolve(createUnicastLookup(), 'valid.com')).rejects.toThrow(
      'Hostname resolved to non-unicast address',
    )
    expect(resolvers.resolve4).toHaveBeenCalledWith('valid.com')
  })

  it('applies the unicast check to the result of the lookup it is given', async () => {
    using resolvers = stubResolvers({ 'invalid.com': ['1.2.3.4'] })

    await expect(
      resolve(createUnicastLookup({ lookup: dnsLookup }), 'invalid.com'),
    ).rejects.toThrow('Hostname resolved to non-unicast address')
    expect(resolvers.resolve4).not.toHaveBeenCalled()
    expect(resolvers.resolve6).not.toHaveBeenCalled()
  })

  it('accepts a public address', async () => {
    using lookup = staticLookup('1.2.3.4', 4)

    await expect(
      resolve(createUnicastLookup({ lookup }), 'valid.com'),
    ).resolves.toEqual([{ address: '1.2.3.4', family: 4 }])
  })

  it('forwards the errors of the lookup', async () => {
    using lookup = vi.fn<LookupFunction>((_hostname, _options, callback) => {
      setTimeout(callback, 0, new Error('Lookup timed out'), [])
    })

    await expect(
      resolve(createUnicastLookup({ lookup }), 'valid.com'),
    ).rejects.toThrow('Lookup timed out')
  })

  it.each(['010.0.0.1', '0x7f.0.0.1', 'valid.com', ''])(
    'rejects the invalid address %j',
    async (address) => {
      // `ipaddr.js` would read `010.0.0.1` as the unicast `8.0.0.1`
      using lookup = staticLookup(address, 4)

      await expect(
        resolve(createUnicastLookup({ lookup }), 'valid.com'),
      ).rejects.toThrow('Hostname resolved to an invalid address')
    },
  )

  it('rejects an empty result', async () => {
    // `net.connect` throws an uncaught exception when an `all` lookup
    // succeeds without any address.
    using lookup = vi.fn<LookupFunction>((_hostname, _options, callback) => {
      setTimeout(callback, 0, null, [])
    })

    await expect(
      resolve(createUnicastLookup({ lookup }), 'valid.com'),
    ).rejects.toThrow('Hostname did not resolve to any address')
  })

  it('checks the address by its own family, not the one from the lookup', async () => {
    // Parsing by the reported family would throw from the (asynchronous)
    // callback, escaping as an uncaught exception instead of a rejection.
    using lookup = staticLookup('127.0.0.1', 6)

    await expect(
      resolve(createUnicastLookup({ lookup }), 'valid.com'),
    ).rejects.toThrow('Hostname resolved to non-unicast address')
  })

  it.each([true, false])(
    'reports the family of the address, not the one from the lookup (all: %s)',
    async (all) => {
      using lookup = staticLookup('1.2.3.4', 6)

      await expect(
        resolve(createUnicastLookup({ lookup }), 'valid.com', all),
      ).resolves.toEqual(
        all
          ? [{ address: '1.2.3.4', family: 4 }]
          : { address: '1.2.3.4', family: 4 },
      )
    },
  )
})

/**
 * Resolves `hostname` through `lookup`: every address when `all`, otherwise
 * one address and its family.
 */
function resolve(lookup: LookupFunction, hostname: string, all = true) {
  return new Promise((resolve, reject) => {
    lookup(hostname, { all }, (err, address, family) => {
      if (err) reject(err)
      else resolve(all ? address : { address, family })
    })
  })
}

/**
 * A lookup that answers every hostname with {@link address}, honoring
 * `options.all` as `net.connect` requires.
 */
function staticLookup(address: string, family: number) {
  return vi.fn<LookupFunction>((_hostname, options, callback) => {
    if (options.all) setTimeout(callback, 0, null, [{ address, family }])
    else setTimeout(callback, 0, null, address, family)
  })
}
