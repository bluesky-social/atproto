import { type LookupFunction, isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import type { UrlPolicyReason } from '@atproto-labs/fetch'
import { type AsDestroyable, asDestroyable, noop } from '../util.js'
import { createResolverLookup, systemDnsLookup } from './lookup.js'

const { IPv4, IPv6 } = ipaddr

function parseIpHostname(
  hostname: string,
): ipaddr.IPv4 | ipaddr.IPv6 | undefined {
  if (IPv4.isIPv4(hostname)) {
    return IPv4.parse(hostname)
  }

  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return IPv6.parse(hostname.slice(1, -1))
  }

  return undefined
}

export function isUnicastIpHostname(hostname: string): boolean | undefined {
  const ip = parseIpHostname(hostname)
  return ip ? ip.range() === 'unicast' : undefined
}

/**
 * Rejects urls whose host is a literal non-unicast IP address.
 *
 * @note This is *not* redundant with {@link unicastLookup}: NodeJS does not
 * perform DNS resolution for literal-IP hosts, so the connect-time lookup is
 * never invoked for them. Without this check, a request to (or a redirect
 * towards) `http://127.0.0.1/` would not be checked at all.
 */
export function checkUnicastPolicy(url: URL): UrlPolicyReason | undefined {
  if (url.hostname && isUnicastIpHostname(url.hostname) === false) {
    return 'Hostname is a non-unicast address'
  }
  return undefined
}

/**
 * {@link createUnicastLookup} over the system's `dns.lookup`, which hosts users
 * name are better not resolved with: see {@link createResolverLookup}.
 */
export const unicastLookup: LookupFunction = createUnicastLookup({
  lookup: systemDnsLookup,
})

export type CreateUnicastLookupOptions = {
  lookup?: LookupFunction
}

/**
 * Applies the unicast check to the addresses returned by {@link lookupInput}
 * ({@link createResolverLookup} by default).
 *
 * @note A custom lookup's result is not trusted to be well formed: an address
 * that is not a valid IP is rejected (rather than thrown on, which would
 * escape as an uncaught exception from an asynchronous callback), and the
 * family is derived from the address rather than taken from the lookup.
 */
export function createUnicastLookup({
  lookup: lookupInput,
}: CreateUnicastLookupOptions = {}): AsDestroyable<LookupFunction> {
  const lookupLocal = lookupInput ? undefined : createResolverLookup()
  const lookupFn = lookupLocal ?? lookupInput!
  const destroy = lookupLocal ? () => lookupLocal.destroy() : noop

  const lookup: LookupFunction = (hostname, options, callback) => {
    if (isLocalHostname(hostname)) {
      callback(new Error('Hostname is not a public domain'), [])
      return
    }

    lookupFn(hostname, options, (err, address, family) => {
      if (err) {
        callback(err, address, family)
        return
      }

      const ips = Array.isArray(address)
        ? address.map((entry) => parseLookupAddress(entry?.address))
        : [parseLookupAddress(address)]

      if (ips.length === 0) {
        // @NOTE `net.connect` throws an uncaught exception when an `all`
        // lookup succeeds without any address.
        callback(
          new Error('Hostname did not resolve to any address'),
          address,
          family,
        )
      } else if (ips.includes(null)) {
        callback(
          new Error('Hostname resolved to an invalid address'),
          address,
          family,
        )
      } else if (ips.some(isNotUnicast)) {
        callback(
          new Error('Hostname resolved to non-unicast address'),
          address,
          family,
        )
      } else if (Array.isArray(address)) {
        // @NOTE `net.connect` dials each address by its family, which is
        // derived from the address here too.
        callback(
          null,
          address.map((entry) => ({ ...entry, family: isIP(entry.address) })),
        )
      } else {
        callback(null, address, isIP(address))
      }
    })
  }

  return asDestroyable(lookup, destroy)
}

/**
 * @param hostname - a syntactically valid hostname
 * @returns whether the hostname is a name typically used for on locale area networks.
 * @note **DO NOT** use for security reasons. Only as heuristic.
 */
function isLocalHostname(hostname: string): boolean {
  const parts = hostname.split('.')
  if (parts.length < 2) return true

  const tld = parts.at(-1)!.toLowerCase()
  return (
    tld === 'test' ||
    tld === 'local' ||
    tld === 'localhost' ||
    tld === 'invalid' ||
    tld === 'example'
  )
}

function isNotUnicast(ip: ipaddr.IPv4 | ipaddr.IPv6 | null): boolean {
  return ip?.range() !== 'unicast'
}

function parseLookupAddress(
  address: unknown,
): ipaddr.IPv4 | ipaddr.IPv6 | null {
  // @NOTE The address comes from a caller-provided lookup, so its type is not
  // guaranteed. `isIP` coerces its argument to a string (accepting e.g. an
  // `ipaddr.js` object) while `ipaddr.parse` throws on anything but a string,
  // which would escape the lookup callback as an uncaught exception.
  if (typeof address !== 'string') return null

  // @NOTE `isIP` is the check `net.connect` applies to the address it dials,
  // and is stricter than `ipaddr.parse`, which reads `010.0.0.1` as `8.0.0.1`.
  const version = isIP(address)
  if (version === 0) return null

  const ip = version === 4 ? IPv4.parse(address) : IPv6.parse(address)

  if (ip instanceof IPv6 && ip.isIPv4MappedAddress()) {
    return ip.toIPv4Address()
  } else {
    return ip
  }
}
