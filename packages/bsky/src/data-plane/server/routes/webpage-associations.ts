import type { ServiceImpl } from '@connectrpc/connect'
import type { Service } from '../../../proto/bsky_connect.js'

// @NOTE The built-in dataplane does not fetch webpages, so no URL has evidence.
export default (): Partial<ServiceImpl<typeof Service>> => ({
  async getWebpageAssociations(req) {
    return {
      associations: req.urls.map((url) => ({ url, found: false })),
    }
  },
})
