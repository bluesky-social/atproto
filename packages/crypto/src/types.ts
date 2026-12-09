export interface Signer {
  jwtAlg: string
  sign(msg: Uint8Array): Promise<Uint8Array>
}

export interface Didable {
  did(): string
}

export interface Keypair extends Signer, Didable {}

export interface ExportableKeypair extends Keypair {
  export(): Promise<Uint8Array>
}

export type DidKeyPlugin = {
  prefix: Uint8Array
  jwtAlg: string
  /** Longest base58btc multikey this plugin decodes. Defaults to 128. */
  maxBase58KeyLength?: number
  verifySignature: (
    did: string,
    msg: Uint8Array,
    data: Uint8Array,
    opts?: VerifyOptions,
  ) => Promise<boolean>

  compressPubkey: (uncompressed: Uint8Array) => Uint8Array
  decompressPubkey: (compressed: Uint8Array) => Uint8Array
}

export type VerifyOptions = {
  /**
   * Accept high-S and DER-encoded ECDSA signatures. ML-DSA has a single
   * signature encoding and no malleability rule, so this has no effect there.
   */
  allowMalleableSig?: boolean
  /** Require a specific ECDSA signature encoding. No effect for ML-DSA. */
  format?: 'compact' | 'der'
}

export type DidKeyOptions = {
  /** Key types to accept. Defaults to P-256 and secp256k1. */
  plugins?: DidKeyPlugin[]
}
