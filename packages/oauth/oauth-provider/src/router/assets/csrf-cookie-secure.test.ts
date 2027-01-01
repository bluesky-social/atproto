import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { setupCsrfToken, validateCsrfToken } from './csrf.js'

async function cookieHeaders(
  handler: (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
  ) => Promise<void>,
): Promise<string[]> {
  const server = createServer((req, res) => {
    handler(req, res)
      .then(() => res.end())
      .catch(() => {
        res.statusCode = 400
        res.end()
      })
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const { port } = server.address() as AddressInfo
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const req = httpRequest({ port, path: '/' }, (res) => {
        res.resume()
        res.on('end', () => {
          const raw = res.headers['set-cookie'] ?? []
          resolve(Array.isArray(raw) ? raw : [raw])
        })
      })
      req.on('error', reject)
      req.end()
    })
  } finally {
    server.close()
  }
}

describe('CSRF cookie Secure attribute (#6240)', () => {
  it('marks the cookie Secure by default', async () => {
    const cookies = await cookieHeaders((req, res) => setupCsrfToken(req, res))
    expect(
      cookies.some((c) => c.startsWith('csrf-token=') && /;\s*Secure/i.test(c)),
    ).toBe(true)
  })

  it('does not mark the cookie Secure when the issuer is http', async () => {
    const cookies = await cookieHeaders((req, res) =>
      setupCsrfToken(req, res, false),
    )
    const csrf = cookies.find((c) => c.startsWith('csrf-token='))
    expect(csrf).toBeDefined()
    expect(csrf).not.toMatch(/;\s*Secure/i)
  })

  it('keeps the refreshed cookie non-Secure during validation for an http issuer', async () => {
    const cookies = await cookieHeaders((req, res) =>
      validateCsrfToken(req, res, false),
    )
    const csrf = cookies.find((c) => c.startsWith('csrf-token='))
    expect(csrf).toBeDefined()
    expect(csrf).not.toMatch(/;\s*Secure/i)
  })
})
