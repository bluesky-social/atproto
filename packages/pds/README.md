# @atproto/pds: Personal Data Server (PDS)

TypeScript reference implementation of an atproto PDS.

[![NPM](https://img.shields.io/npm/v/@atproto/pds)](https://www.npmjs.com/package/@atproto/pds)
[![Github CI Status](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml/badge.svg)](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml)

If you are interested in self-hosting a PDS, you probably want this repository instead, which has a thin service wrapper, documentation, a Dockerfile, etc: https://github.com/bluesky-social/pds

## Blob downloads

With S3 blob storage, `com.atproto.sync.getBlob` can respond with a
non-cacheable 307 redirect to a presigned download URL valid for one minute,
instead of streaming the blob through the PDS. This is disabled by default: set
`PDS_BLOBSTORE_S3_PRESIGNED_DOWNLOADS=true` to enable it. Disk blob storage
always streams the response directly. Downloads retain their MIME type and use
`Content-Disposition: attachment`. Redirected downloads are served from the
bucket's origin with `Cache-Control: private`, but without the
`X-Content-Type-Options: nosniff` and `Content-Security-Policy` headers of
streamed downloads, as a presigned URL can only set a few response headers.
`HEAD` requests are never redirected, since a presigned URL only accepts the
method it was signed for: the PDS answers them from the blob's stored size and
MIME type.

Presigned URLs use the configured S3 region, endpoint, and path style. For
Cloudflare R2, set `PDS_BLOBSTORE_S3_REGION=auto` and
`PDS_BLOBSTORE_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`,
along with the bucket and access credentials. Before enabling presigned
downloads, make sure that:

- The bucket does not allow public access, so that blobs are only served
  through presigned URLs, which are issued after the availability checks.
- The endpoint is reachable by clients. Leave presigned downloads disabled for
  a MinIO container on a private network or a VPC-only endpoint. The Bluesky
  AppView only follows redirects to public `https:` URLs.
- The bucket's CORS rules allow any origin (`AllowedOrigins: *`), `GET`
  requests (`AllowedMethods: GET`), and any request header
  (`AllowedHeaders: *`). After the cross-origin redirect, browsers send
  `Origin: null` rather than the application's origin, so listing application
  origins is not enough. They also resend every request header of the client
  but `Authorization`. The presigned URL is the authorization and these
  requests carry no cookies, so `*` grants nothing the URL does not.

Account and blob availability are checked before issuing each redirect.
Already-issued URLs may remain usable until they expire, unless the object
is removed or quarantined.

## License

This project is dual-licensed under MIT and Apache 2.0 terms:

- MIT license ([LICENSE-MIT.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-MIT.txt) or http://opensource.org/licenses/MIT)
- Apache License, Version 2.0, ([LICENSE-APACHE.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-APACHE.txt) or http://www.apache.org/licenses/LICENSE-2.0)

Downstream projects and end users may chose either license individually, or both together, at their discretion. The motivation for this dual-licensing is the additional software patent assurance provided by Apache 2.0.
