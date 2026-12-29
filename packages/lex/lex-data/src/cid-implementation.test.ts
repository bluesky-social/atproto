import { assert, describe, expect, it } from 'vitest'
import { BytesCid, createCustomCid } from './_cid-implementation.test.js'
import { ui8Equals } from './uint8array.js'

describe(BytesCid, () => {
  it('creates a BytesCid from valid bytes', () => {
    const bytes = new Uint8Array([1, 0x55, 0x12, 3, 1, 2, 3])
    const cid = new BytesCid(bytes)

    assert(cid.version === 1)
    assert(cid.code === 0x55)
    assert(cid.multihash.code === 0x12)
    assert(ui8Equals(cid.multihash.digest, new Uint8Array([1, 2, 3])))
    assert(ui8Equals(cid.bytes, bytes))
    assert(typeof cid.toString === 'function')
    assert(typeof cid.equals === 'function')
  })

  it('throws an error for invalid CID bytes', () => {
    expect(
      () => new BytesCid(new Uint8Array([2, 0x55, 0x12, 3, 1, 2, 3])),
    ).toThrow('Unsupported CID version')
    expect(() => new BytesCid(new Uint8Array([1, 0x55, 0x12]))).toThrow(
      'CID bytes are too short',
    )
    expect(
      () => new BytesCid(new Uint8Array([1, 0x55, 0x12, 4, 1, 2, 3])),
    ).toThrow('CID bytes length mismatch')
  })
})

describe(createCustomCid, () => {
  it('creates a CID with the specified properties', () => {
    const digest = new Uint8Array([1, 2, 3, 4, 5])
    const customCid = createCustomCid(1, 0x55, 0x12, digest)

    assert(customCid.version === 1)
    assert(customCid.code === 0x55)
    assert(customCid.multihash.code === 0x12)
    assert(ui8Equals(customCid.multihash.digest, digest))
    assert(
      ui8Equals(
        customCid.bytes,
        new Uint8Array([1, 0x55, 0x12, 5, 1, 2, 3, 4, 5]),
      ),
    )
    assert(typeof customCid.toString === 'function')
    assert(typeof customCid.equals === 'function')
  })
})
