import { describe, expect, it, vi } from 'vitest'
import { cachedGetter, parseB64uJson } from './util.js'

describe(parseB64uJson, () => {
  it('decodes base64url-encoded JSON', () => {
    // '{"x":"<<??>>"}', whose encoding has both "_" and "-"
    expect(parseB64uJson('eyJ4IjoiPDw_Pz4-In0')).toEqual({ x: '<<??>>' })
  })

  it('accepts padding', () => {
    expect(parseB64uJson('eyJhIjoxfQ==')).toEqual({ a: 1 })
    expect(parseB64uJson('eyJhIjoxfQ')).toEqual({ a: 1 })
    // '{"x":"<<??>>"}' and '{"x":"<<??>"}', padded with one and two "="
    expect(parseB64uJson('eyJ4IjoiPDw_Pz4-In0=')).toEqual({ x: '<<??>>' })
    expect(parseB64uJson('eyJ4IjoiPDw_Pz4ifQ==')).toEqual({ x: '<<??>' })
  })

  it('rejects invalid padding', () => {
    expect(() => parseB64uJson('eyJhIjoxfQ=')).toThrow()
    expect(() => parseB64uJson('eyJhIjoxfQ===')).toThrow()
    expect(() => parseB64uJson('eyJ4IjoiPDw_Pz4-In0==')).toThrow()
  })

  it('rejects whitespace', () => {
    expect(() => parseB64uJson('eyJhIjox fQ')).toThrow()
    expect(() => parseB64uJson('eyJhIjoxfQ\n')).toThrow()
  })

  it('rejects the base64 alphabet', () => {
    expect(() => parseB64uJson('eyJ4IjoiPDw/Pz4+In0')).toThrow()
    expect(() => parseB64uJson('eyJ4IjoiPDw/Pz4+In0=')).toThrow()
  })

  it('rejects input that is not JSON', () => {
    expect(() => parseB64uJson('bm9wZQ')).toThrow(SyntaxError)
  })
})

describe(cachedGetter, () => {
  // The vitest transform (oxc) only lowers legacy decorators: apply it by hand,
  // as `@cachedGetter get value()` would.
  const decorate = (
    context: Pick<
      ClassGetterDecoratorContext<Subject, unknown>,
      'name' | 'private'
    >,
  ) => {
    const { get } = Object.getOwnPropertyDescriptor(Subject.prototype, 'value')!
    return cachedGetter(get!, {
      kind: 'getter',
      static: false,
      ...context,
    } as ClassGetterDecoratorContext<Subject, unknown>)
  }

  class Subject {
    constructor(readonly compute: () => unknown) {}

    get value(): unknown {
      return this.compute()
    }
  }

  Object.defineProperty(Subject.prototype, 'value', {
    get: decorate({ name: 'value', private: false }),
    configurable: true,
  })

  it('computes the value once per instance', () => {
    const compute = vi.fn(() => ({}))
    const subject = new Subject(compute)
    expect(subject.value).toBe(subject.value)
    expect(compute).toHaveBeenCalledOnce()
  })

  it('caches each instance separately', () => {
    const a = new Subject(() => 'a')
    const b = new Subject(() => 'b')
    expect(a.value).toBe('a')
    expect(b.value).toBe('b')
    expect(a.value).toBe('a')
  })

  it('caches undefined', () => {
    const compute = vi.fn(() => undefined)
    const subject = new Subject(compute)
    expect(subject.value).toBeUndefined()
    expect(subject.value).toBeUndefined()
    expect(compute).toHaveBeenCalledOnce()
  })

  it('does not cache a value that threw', () => {
    const compute = vi
      .fn<() => unknown>()
      .mockImplementationOnce(() => {
        throw new Error('nope')
      })
      .mockImplementation(() => 'ok')
    const subject = new Subject(compute)
    expect(() => subject.value).toThrow('nope')
    expect(subject.value).toBe('ok')
    expect(subject.value).toBe('ok')
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('leaves the instance untouched', () => {
    const subject = new Subject(() => 1)
    const keys = Reflect.ownKeys(subject)
    expect(subject.value).toBe(1)
    expect(Reflect.ownKeys(subject)).toEqual(keys)
  })

  it('works on frozen instances', () => {
    const compute = vi.fn(() => 1)
    const subject = Object.freeze(new Subject(compute))
    expect(subject.value).toBe(1)
    expect(subject.value).toBe(1)
    expect(compute).toHaveBeenCalledOnce()
  })

  it('rejects private getters', () => {
    expect(() => decorate({ name: '#value', private: true })).toThrow(
      'Cannot apply cachedGetter to private property #value',
    )
  })
})
