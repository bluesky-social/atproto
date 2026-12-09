import { describe, expect, it, test, vi } from 'vitest'
import { formatList, timeoutSignal } from './util.js'

describe(formatList, () => {
  it('quotes each value', () => {
    expect(formatList(['ES256', 'Ed25519'])).toBe('"ES256", "Ed25519"')
  })

  it('names an empty list', () => {
    expect(formatList([])).toBe('none')
  })

  it('cuts the list short', () => {
    const values = Array.from({ length: 10 }, (_, i) => `${i}`)
    expect(formatList(values)).toBe(
      '"0", "1", "2", "3", "4", "5", "6", "7", and 2 more',
    )
    expect(formatList(values, 10)).not.toContain('more')
  })

  it('cuts each value short', () => {
    expect(formatList(['a'.repeat(1000)])).toBe(`"${'a'.repeat(32)}"…`)
  })

  test.each([
    {
      note: 'line breaks',
      value: 'X\r\nERROR forged',
      expected: '"X\\r\\nERROR forged"',
    },
    {
      note: 'other control characters',
      value: '\x1b[31m\x7f',
      expected: '"\\u001b[31m\\u007f"',
    },
    {
      note: 'Unicode line separators',
      value: 'a\u2028b\u0085',
      expected: '"a\\u2028b\\u0085"',
    },
    { note: 'quotes', value: 'a", "b', expected: '"a\\", \\"b"' },
    {
      note: 'non-ASCII characters',
      value: 'é\u{1f600}',
      expected: '"\\u00e9\\ud83d\\ude00"',
    },
  ])('escapes $note', ({ value, expected }) => {
    const formatted = formatList([value])
    expect(formatted).toBe(expected)
    expect(formatted).toMatch(/^[\x20-\x7e]+$/)
    expect(JSON.parse(formatted)).toBe(value)
  })
})

describe(timeoutSignal, () => {
  describe('with native AbortSignal.timeout', () => {
    it('delegates to the native implementation when available', () => {
      using spy = vi.spyOn(AbortSignal, 'timeout')

      const signal = timeoutSignal(1000)

      expect(spy).toHaveBeenCalledOnce()
      expect(spy).toHaveBeenCalledWith(1000)
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal.aborted).toBe(false)
    })

    it('returns a signal that actually aborts after the timeout', async () => {
      const signal = timeoutSignal(5)
      expect(signal.aborted).toBe(false)

      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(signal.aborted).toBe(true)
    })
  })

  describe('without native AbortSignal.timeout (e.g. React Native)', () => {
    // Only this describe's tests run without the native method, hence a chain
    // of its own.
    const it = test.extend(
      'withoutNativeTimeout',
      { auto: true },
      ({}, { onCleanup }) => {
        vi.useFakeTimers()
        const original = AbortSignal.timeout
        // Simulate a runtime that does not implement the static method.
        // @ts-expect-error intentionally removing a built-in to emulate RN
        AbortSignal.timeout = undefined
        onCleanup(() => {
          AbortSignal.timeout = original
          vi.useRealTimers()
        })
      },
    )

    it('does not throw and returns a usable AbortSignal', () => {
      const signal = timeoutSignal(1000)
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal.aborted).toBe(false)
    })

    it('aborts the signal once the timeout elapses', () => {
      const signal = timeoutSignal(1000)
      const onAbort = vi.fn()
      signal.addEventListener('abort', onAbort)

      vi.advanceTimersByTime(999)
      expect(signal.aborted).toBe(false)
      expect(onAbort).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(signal.aborted).toBe(true)
      expect(onAbort).toHaveBeenCalledOnce()
    })

    it('aborts with a TimeoutError reason', () => {
      const signal = timeoutSignal(1000)
      vi.advanceTimersByTime(1000)

      expect(signal.reason).toBeInstanceOf(DOMException)
      expect(signal.reason.name).toBe('TimeoutError')
    })

    it('falls back to a plain Error when DOMException is unavailable', () => {
      using _ = vi
        .spyOn(globalThis, 'DOMException', 'get')
        // @ts-expect-error intentionally removing a built-in to emulate React Native
        .mockImplementation(() => undefined)

      const signal = timeoutSignal(1000)
      vi.advanceTimersByTime(1000)

      expect(signal.aborted).toBe(true)
      expect(signal.reason).toBeInstanceOf(Error)
    })
  })
})
