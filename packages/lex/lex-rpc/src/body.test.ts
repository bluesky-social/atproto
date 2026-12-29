import { describe, expect, expectTypeOf, it } from 'vitest'
import { withoutGlobal } from './_globals.test.ts'
import {
  isAsyncIterable,
  isBlobLike,
  isReadableStream,
  toReadableStream,
  toReadableStreamPonyfill,
} from './body.js'

describe(isBlobLike, () => {
  it('returns true for native Blob', () => {
    expect(isBlobLike(new Blob(['hello']))).toBe(true)
  })

  it('returns true for native File', () => {
    expect(isBlobLike(new File(['hello'], 'test.txt'))).toBe(true)
  })

  it('returns false for null', () => {
    expect(isBlobLike(null)).toBe(false)
  })

  it('returns false for undefined', () => {
    expect(isBlobLike(undefined)).toBe(false)
  })

  it('returns false for primitives', () => {
    expect(isBlobLike(42)).toBe(false)
    expect(isBlobLike('string')).toBe(false)
    expect(isBlobLike(true)).toBe(false)
  })

  it('returns false for plain objects', () => {
    expect(isBlobLike({})).toBe(false)
    expect(isBlobLike({ stream: () => {} })).toBe(false)
  })

  it('returns true for Blob-like objects with [Symbol.toStringTag] = "Blob"', () => {
    const blobLike = {
      [Symbol.toStringTag]: 'Blob',
      stream: () => new ReadableStream(),
    }
    expect(isBlobLike(blobLike)).toBe(true)
  })

  it('returns true for File-like objects with [Symbol.toStringTag] = "File"', () => {
    const fileLike = {
      [Symbol.toStringTag]: 'File',
      stream: () => new ReadableStream(),
    }
    expect(isBlobLike(fileLike)).toBe(true)
  })

  it('returns false for objects with Blob tag but no stream method', () => {
    const notBlob = {
      [Symbol.toStringTag]: 'Blob',
    }
    expect(isBlobLike(notBlob)).toBe(false)
  })

  it('returns false for objects with Blob tag but non-function stream', () => {
    const notBlob = {
      [Symbol.toStringTag]: 'Blob',
      stream: 'not a function',
    }
    expect(isBlobLike(notBlob)).toBe(false)
  })
})

describe(isAsyncIterable, () => {
  it('returns true for async generators', () => {
    async function* gen() {
      yield 1
    }
    expect(isAsyncIterable(gen())).toBe(true)
  })

  it('returns true for objects with Symbol.asyncIterator', () => {
    const iterable = {
      [Symbol.asyncIterator]() {
        return { next: async () => ({ done: true, value: undefined }) }
      },
    }
    expect(isAsyncIterable(iterable)).toBe(true)
  })

  it('returns false for null', () => {
    expect(isAsyncIterable(null)).toBe(false)
  })

  it('returns false for undefined', () => {
    expect(isAsyncIterable(undefined)).toBe(false)
  })

  it('returns false for plain objects', () => {
    expect(isAsyncIterable({})).toBe(false)
  })

  it('returns false for sync iterables', () => {
    expect(isAsyncIterable([1, 2, 3])).toBe(false)
    expect(isAsyncIterable('string')).toBe(false)
  })
})

describe(isReadableStream, () => {
  it('returns true for a ReadableStream', () => {
    expect(isReadableStream(new ReadableStream())).toBe(true)
  })

  it('returns false for other values', () => {
    expect(isReadableStream(new Blob([]))).toBe(false)
    expect(isReadableStream(new Uint8Array([1]))).toBe(false)
    expect(isReadableStream((async function* () {})())).toBe(false)
    expect(isReadableStream(null)).toBe(false)
    expect(isReadableStream(undefined)).toBe(false)
  })

  it('returns false when the environment has no ReadableStream', () => {
    const stream = new ReadableStream()
    using _ = withoutGlobal('ReadableStream')
    expect(isReadableStream(stream)).toBe(false)
  })

  it('narrows to ReadableStream', () => {
    expectTypeOf(isReadableStream).guards.toEqualTypeOf<ReadableStream>()
  })
})

describe(toReadableStream, () => {
  it('throws when the environment has no ReadableStream', () => {
    async function* gen() {
      yield new Uint8Array([1])
    }

    using _ = withoutGlobal('ReadableStream')
    expect(() => toReadableStream(gen())).toThrow(
      'ReadableStream is not supported in this environment',
    )
  })

  it('converts async iterable to ReadableStream', async () => {
    async function* gen() {
      yield new Uint8Array([1, 2])
      yield new Uint8Array([3, 4])
    }

    const stream = toReadableStream(gen())
    const reader = stream.getReader()

    const chunk1 = await reader.read()
    expect(chunk1.done).toBe(false)
    expect(chunk1.value).toEqual(new Uint8Array([1, 2]))

    const chunk2 = await reader.read()
    expect(chunk2.done).toBe(false)
    expect(chunk2.value).toEqual(new Uint8Array([3, 4]))

    const end = await reader.read()
    expect(end.done).toBe(true)
  })

  it('handles empty async iterable', async () => {
    async function* gen() {
      // yields nothing
    }

    const stream = toReadableStream(gen())
    const reader = stream.getReader()

    const result = await reader.read()
    expect(result.done).toBe(true)
  })

  it('can be consumed with Response API', async () => {
    async function* gen() {
      yield new TextEncoder().encode('hello ')
      yield new TextEncoder().encode('world')
    }

    const stream = toReadableStream(gen())
    const response = new Response(stream)
    const text = await response.text()
    expect(text).toBe('hello world')
  })

  it('propagates errors from the async iterable', async () => {
    async function* gen() {
      yield new Uint8Array([1])
      throw new Error('stream error')
    }

    const stream = toReadableStream(gen())
    const reader = stream.getReader()

    // First chunk succeeds
    await reader.read()

    // Second read should reject
    await expect(reader.read()).rejects.toThrow('stream error')
  })
})

describe(toReadableStreamPonyfill, () => {
  it('converts async iterable to ReadableStream', async () => {
    async function* gen() {
      yield new Uint8Array([1, 2])
      yield new Uint8Array([3, 4])
    }

    const stream = toReadableStreamPonyfill(gen())
    const reader = stream.getReader()

    const chunk1 = await reader.read()
    expect(chunk1.done).toBe(false)
    expect(chunk1.value).toEqual(new Uint8Array([1, 2]))

    const chunk2 = await reader.read()
    expect(chunk2.done).toBe(false)
    expect(chunk2.value).toEqual(new Uint8Array([3, 4]))

    const end = await reader.read()
    expect(end.done).toBe(true)
  })

  it('handles empty async iterable', async () => {
    async function* gen() {
      // yields nothing
    }

    const stream = toReadableStreamPonyfill(gen())
    const reader = stream.getReader()

    const result = await reader.read()
    expect(result.done).toBe(true)
  })

  it('can be consumed with Response API', async () => {
    async function* gen() {
      yield new TextEncoder().encode('hello ')
      yield new TextEncoder().encode('world')
    }

    const stream = toReadableStreamPonyfill(gen())
    const response = new Response(stream)
    const text = await response.text()
    expect(text).toBe('hello world')
  })

  it('propagates errors from the async iterable', async () => {
    async function* gen() {
      yield new Uint8Array([1])
      throw new Error('stream error')
    }

    const stream = toReadableStreamPonyfill(gen())
    const reader = stream.getReader()

    await reader.read()
    await expect(reader.read()).rejects.toThrow('stream error')
  })

  it('calls iterator.return() on cancel', async () => {
    let returned = false
    const iterable: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            return { done: false, value: new Uint8Array([1]) }
          },
          async return() {
            returned = true
            return { done: true, value: undefined }
          },
        }
      },
    }

    const stream = toReadableStreamPonyfill(iterable)
    const reader = stream.getReader()

    await reader.read()
    await reader.cancel()

    expect(returned).toBe(true)
  })
})
