import { base32 } from 'multiformats/bases/base32'
import { CID } from 'multiformats/cid'
import { create as createDigest } from 'multiformats/hashes/digest'
import type { Cid } from './cid.js'
import { ui8Equals } from './uint8array.js'

export class BytesCid implements Cid {
  constructor(readonly bytes: Uint8Array) {
    if (this.bytes.length < 4) {
      throw new Error('CID bytes are too short')
    }
    if (this.bytes[0] > 1) {
      throw new Error('Unsupported CID version')
    }
    if (this.bytes.length !== 4 + this.bytes[3]) {
      throw new Error('CID bytes length mismatch')
    }
  }

  get version(): 0 | 1 {
    return this.bytes[0] as 0 | 1
  }

  get code(): number {
    return this.bytes[1]
  }

  get multihash(): { code: number; digest: Uint8Array } {
    const code = this.bytes[2]
    const digest = this.bytes.subarray(4)
    return { code, digest }
  }

  equals(other: Cid): boolean {
    return ui8Equals(this.bytes, other.bytes)
  }

  toString(): string {
    return base32.encode(this.bytes)
  }
}

/**
 * A minimal custom implementation of the `Cid` interface for testing purposes.
 */
export function createCustomCid<
  TVersion extends 0 | 1,
  TCodec extends number,
  THashCode extends number,
>(
  version: TVersion,
  code: TCodec,
  hashCode: THashCode,
  digest: Uint8Array,
): Cid<TVersion, TCodec, THashCode> {
  return {
    version,
    code,
    multihash: { code: hashCode, digest },
    bytes: new Uint8Array([version, code, hashCode, digest.length, ...digest]),
    toString,
    equals,
  }
}

function equals(this: Cid, other: Cid): boolean {
  return (
    this.version === other.version &&
    this.code === other.code &&
    this.multihash.code === other.multihash.code &&
    ui8Equals(this.multihash.digest, other.multihash.digest)
  )
}

function toString(this: Cid): string {
  return CID.create(
    this.version,
    this.code,
    createDigest(this.multihash.code, this.multihash.digest),
  ).toString()
}
