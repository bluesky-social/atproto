import type * as bsky from '@atproto/bsky'
import type * as bsync from '@atproto/bsync'
import type { ExportableKeypair, Keypair } from '@atproto/crypto'
import type { DidString } from '@atproto/lex-schema'
import type * as ozone from '@atproto/ozone'
import type * as pds from '@atproto/pds'
import type { ReservedPort } from './reserve-port.js'

export type IntrospectConfig = {
  port?: number
}

export type PlcConfig = {
  port?: number
  version?: string
}

export type PdsConfig = Partial<pds.ServerEnvironment> & {
  didPlcUrl: string
  migration?: string
  /** A socket for the PDS to take over, rather than one it reserves itself. */
  socket?: ReservedPort
}

export type BskyConfig = Partial<bsky.ServerConfig> & {
  bsyncUrl: string
  plcUrl: string
  dbPostgresUrl: string
  dbPostgresSchema: string
  redisHost: string
  migration?: string
  privateKey?: string
}

export type BsyncConfig = Partial<bsync.ServerEnvironment> & {
  dbUrl: string
}

export type OzoneConfig = Partial<ozone.OzoneEnvironment> & {
  plcUrl: string
  appviewUrl: string
  appviewDid: string
  dbPostgresUrl: string
  migration?: string
  /** A socket for ozone to take over, rather than one it reserves itself. */
  socket?: ReservedPort
  signingKey?: ExportableKeypair
  imgInvalidator?: ozone.ImageInvalidator
  videoInvalidator?: ozone.VideoInvalidator
}

export type TestServerParams = {
  dbPostgresUrl: string
  dbPostgresSchema: string
  // @NOTE A network binds the sockets of its services itself
  pds: Partial<PdsConfig> & { socket?: never }
  plc: Partial<PlcConfig>
  bsky: Partial<BskyConfig>
  ozone: Partial<OzoneConfig> & { socket?: never }
  introspect: Partial<IntrospectConfig>
  extraPdses: number
  /**
   * Create a lexicon-authority account and point every PDS at it, so lexicon
   * documents (permission sets, `space` declarations) resolve. Opt-in: it costs
   * an account creation plus a record write per document, which most tests don't
   * need. `TestNetwork` always does this.
   */
  lexiconAuthority: boolean
}

export type DidAndKey = {
  did: DidString
  key: Keypair
}
