import { assert, describe, expect, it, test } from 'vitest'
import { MAX_CBOR_NESTED_LEVELS } from '@atproto/lex-data'
import {
  type CopyMode,
  type DeepTransformOptions,
  deepTransform,
} from './deep-transform.js'

const noop = () => {}

describe(deepTransform, () => {
  describe('noop transform', () => {
    it('handles primitives', () => {
      expect(deepTransform(null, noop)).toBe(null)
      expect(deepTransform(true, noop)).toBe(true)
      expect(deepTransform(false, noop)).toBe(false)
      expect(deepTransform('hello', noop)).toBe('hello')
      expect(deepTransform(123, noop)).toBe(123)
    })

    it('handles empty arrays', () => {
      const input: unknown[] = []
      const result = deepTransform(input, noop)
      // No copy
      expect(result).toBe(input)
      // No transformation
      expect(result).toStrictEqual([])
    })

    it('handles empty objects', () => {
      const input = {}
      const result = deepTransform(input, noop)
      // No copy
      expect(result).toBe(input)
      // No transformation
      expect(result).toStrictEqual({})
    })

    it('handles arrays with primitives', () => {
      const input = [1, 2, 3]
      const result = deepTransform(input, noop)
      // No copy
      expect(result).toBe(input)
      // No transformation
      expect(result).toStrictEqual([1, 2, 3])
    })

    it('handles objects with primitives', () => {
      const input = { a: 1, b: 'hello', c: true }
      const result = deepTransform(input, noop)
      // No copy
      expect(result).toBe(input)
      // No transformation
      expect(result).toStrictEqual({ a: 1, b: 'hello', c: true })
    })

    it('handles mixed array and object nesting', () => {
      const input = {
        arrays: [
          [1, 2],
          [3, 4],
        ],
        objects: { nested: { value: 1 } },
      }

      const result = deepTransform(input, noop)
      // No copy
      expect(result).toBe(input)
      // No transformation
      expect(result).toStrictEqual({
        arrays: [
          [1, 2],
          [3, 4],
        ],
        objects: { nested: { value: 1 } },
      })
    })

    it('rejects undefined', () => {
      expect(() => deepTransform(undefined, noop)).toThrow()
    })

    it('rejects functions', () => {
      expect(() => deepTransform(() => {}, noop)).toThrow()
    })

    it('rejects symbols', () => {
      expect(() => deepTransform(Symbol('test'), noop)).toThrow()
    })
  })

  describe('strict mode', () => {
    it('rejects invalid numbers in strict mode', () => {
      expect(() =>
        deepTransform(123.456, noop, { allowNonSafeIntegers: false }),
      ).toThrow('Invalid number (got 123.456)')
      expect(() =>
        deepTransform(Number.MAX_SAFE_INTEGER + 1, noop, {
          allowNonSafeIntegers: false,
        }),
      ).toThrow('Invalid number (got 9007199254740992)')
    })

    it('allows non-integer numbers in non-strict mode', () => {
      expect(deepTransform(123.456, noop, { allowNonSafeIntegers: true })).toBe(
        123.456,
      )
    })
  })

  describe('transformation', () => {
    it('applies transformation to root object', () => {
      const input = { type: 'test', value: 123 }
      const result = deepTransform(input, (obj) => {
        if ('type' in obj && obj.type === 'test') {
          return { transformed: true }
        }
      })
      expect(result).toStrictEqual({ transformed: true })
    })

    it('transforms nested objects', () => {
      const input = {
        outer: { type: 'special', value: 1 },
        regular: 'data',
      }
      const result = deepTransform(input, (obj) => {
        if ('type' in obj && obj.type === 'special') {
          return { replaced: true }
        }
      })
      expect(result).toStrictEqual({
        outer: { replaced: true },
        regular: 'data',
      })
    })

    it('lazy copies arrays only when needed', () => {
      const inner = { value: 1 }
      const input = [inner, { value: 2 }, { value: 3 }]

      const result = deepTransform(input, (obj) => {
        if ('value' in obj && obj.value === 2) {
          return { transformed: 2 }
        }
      })

      expect(result).not.toBe(input) // Array was copied
      expect(result).toStrictEqual([
        { value: 1 },
        { transformed: 2 },
        { value: 3 },
      ])
    })

    it('lazy copies objects only when needed', () => {
      const unchanged = { value: 1 }
      const input = {
        unchanged,
        toChange: { type: 'special' },
      }

      const result = deepTransform(input, (obj) => {
        if ('type' in obj && obj.type === 'special') {
          return { changed: true }
        }
      })

      expect(result).not.toBe(input) // Object was copied
      expect((result as any).unchanged).toBe(unchanged) // Unchanged property not copied
      expect((result as any).toChange).toStrictEqual({ changed: true })
    })

    it('transforms deeply nested structures', () => {
      // Create deeply nested structure with transformable objects
      // Level 0 is innermost, level 31 is outermost (within MAX_CBOR_NESTED_LEVELS)
      type Nested = { level: number; child: Nested[] }
      const isNested = (obj: object): obj is Nested => {
        return 'level' in obj
      }
      let nested: Nested[] = []
      for (let i = 0; i < 32; i++) {
        nested = [{ level: i, child: nested }]
      }

      const result = deepTransform(nested, (obj) => {
        if (isNested(obj) && obj.level === 15) {
          return { transformed: true, child: obj.child }
        }
      })

      // Find the transformed level - level 15 is 16 layers from the outside
      let check: any = result
      for (let i = 31; i > 15; i--) {
        expect(Array.isArray(check)).toBe(true)
        expect(check[0]).toHaveProperty('level', i)
        check = check[0].child
      }
      expect(Array.isArray(check)).toBe(true)
      expect(check[0]).toStrictEqual({
        transformed: true,
        child: expect.anything(),
      })
    })

    it('handles nested arrays in objects', () => {
      const input = {
        items: [{ id: 1 }, { id: 2 }],
      }

      const result = deepTransform(input, (obj) => {
        if ('id' in obj && obj.id === 1) {
          return { id: 1, transformed: true }
        }
      })

      expect(result).toStrictEqual({
        items: [{ id: 1, transformed: true }, { id: 2 }],
      })
    })

    it('handles transformation that returns primitives', () => {
      const input = { wrapper: { type: 'number', value: 42 } }
      const result = deepTransform(input, (obj) => {
        if ('type' in obj && obj.type === 'number') {
          return 42 as any
        }
      })
      expect(result).toStrictEqual({ wrapper: 42 })
    })

    it('does not transform arrays themselves', () => {
      const input = [1, 2, 3]
      let transformCalled = false

      const result = deepTransform(input, () => {
        transformCalled = true
        return { should: 'not happen' }
      })

      expect(transformCalled).toBe(false)
      expect(result).toBe(input)
    })
  })

  describe('depth limits', () => {
    it('handles deeply nested objects', () => {
      const LIMIT = 5000

      // maxNestedLevels: LIMIT allows depths [0;LIMIT]. Starting with nested=[]
      // and wrapping N times creates N+1 arrays, so wrapping LIMIT-1 times to
      // get LIMIT nesting levels in total
      type Nested = { nested: Nested } | { end: boolean }
      let nested: Nested = { end: true }
      for (let i = 0; i <= LIMIT - 1; i++) {
        nested = { nested }
      }

      const result = deepTransform(
        nested,
        (val) => {
          // Transform the innermost object
          if ('end' in val) return { end: false }
        },
        { maxNestedLevels: LIMIT },
      ) as { nested: Nested }

      // Object was copied due to transformation
      assert(result !== nested)

      // This should throw due to exceeding maxNestedLevels (we are wrapping one
      // more time to get depth = LIMIT + 1)
      expect(() =>
        deepTransform({ nested }, noop, { maxNestedLevels: LIMIT }),
      ).toThrow('Input is too deeply nested')

      // unwrap result to check the transformation was applied correctly
      let check: Nested = result
      for (let i = 0; i < LIMIT; i++) {
        assert('nested' in check)
        check = check.nested
      }
      expect(check).toStrictEqual({ end: false })

      // Original input should be unchanged
      for (let i = 0; i < LIMIT; i++) {
        assert('nested' in nested)
        nested = nested.nested
      }
      expect(nested).toStrictEqual({ end: true })
    })

    it('uses MAX_CBOR_NESTED_LEVELS in strict mode', () => {
      const LIMIT = MAX_CBOR_NESTED_LEVELS

      let nested: unknown = []
      for (let i = 0; i < LIMIT; i++) nested = [nested]

      expect(() => deepTransform(nested, noop, { strict: true })).not.toThrow()

      nested = [nested]

      expect(() => deepTransform(nested, noop, { strict: true })).toThrow()
    })

    it('enforces custom maxNestedLevels option', () => {
      const LIMIT = 10

      type Nested = [Nested] | []
      let nested: Nested = []
      for (let i = 0; i <= LIMIT - 1; i++) nested = [nested]

      expect(() =>
        deepTransform(nested, noop, { maxNestedLevels: LIMIT }),
      ).not.toThrow()

      nested = [nested]

      expect(() =>
        deepTransform(nested, noop, { maxNestedLevels: LIMIT }),
      ).toThrow('Input is too deeply nested')
    })

    it('enforces very deep nesting limits', () => {
      const LIMIT = 1_000_000

      type Nested = [Nested] | []
      let nested: Nested = []
      for (let i = 0; i <= LIMIT - 1; i++) nested = [nested]

      expect(() =>
        deepTransform(nested, noop, { maxNestedLevels: LIMIT }),
      ).not.toThrow()

      // Wrap one more time creates depth = LIMIT + 1
      nested = [nested]

      expect(() =>
        deepTransform(nested, noop, { maxNestedLevels: LIMIT }),
      ).toThrow('Input is too deeply nested')
    })

    // Objects are offered to the replacer before the nesting limit applies:
    // once transformed, special values (CID, bytes, …) are leaves, as in CBOR.
    describe.each([
      { note: 'recursive', maxRecursionDepth: Infinity },
      { note: 'iterative', maxRecursionDepth: 0 },
    ])('$note path', ({ maxRecursionDepth }) => {
      const LIMIT = 10
      const options = { maxNestedLevels: LIMIT, maxRecursionDepth }
      const replacer = (obj: object) =>
        '$special' in obj ? 'replaced' : undefined

      // Wraps "leaf" in "depth" arrays, putting it at nesting level "depth"
      const nest = (depth: number, leaf: object) => {
        let nested: unknown = leaf
        for (let i = 0; i < depth; i++) nested = [nested]
        return nested
      }

      it('transforms a special object one level past the limit', () => {
        let result = deepTransform(
          nest(LIMIT + 1, { $special: true }),
          replacer,
          options,
        )
        for (let i = 0; i < LIMIT + 1; i++) {
          assert(Array.isArray(result))
          result = result[0]
        }
        expect(result).toBe('replaced')
      })

      it('rejects another object one level past the limit', () => {
        expect(() =>
          deepTransform(nest(LIMIT + 1, { plain: true }), replacer, options),
        ).toThrow('Input is too deeply nested')
      })
    })
  })

  describe('recursion→iteration boundary', () => {
    // Regression: a special value sitting exactly at maxRecursionDepth (the
    // recursion→iteration switch) must still be offered to the replacer. The
    // iterative walker only applies the replacer to a frame's children, never
    // its own root, so without an explicit guard the boundary object would be
    // traversed as a plain object instead of being transformed.
    it('applies the replacer to a special object at exactly maxRecursionDepth', () => {
      const special = { $special: true, keep: 'x' }
      // root(0) → child(1) → child(2) → special(3): boundary hits at depth 3
      const input = { child: { child: { child: special } } }

      const result = deepTransform(
        input,
        (obj) => {
          if ('$special' in obj) return { replaced: true }
        },
        { maxRecursionDepth: 3 },
      )

      expect(result).toStrictEqual({
        child: { child: { child: { replaced: true } } },
      })
    })

    it('still transforms a special object nested below the boundary', () => {
      const special = { $special: true }
      // The boundary object at depth 3 is a plain wrapper; the special value is
      // its child (depth 4), reached through the iterative path.
      const input = { child: { child: { child: { child: special } } } }

      const result = deepTransform(
        input,
        (obj) => {
          if ('$special' in obj) return { replaced: true }
        },
        { maxRecursionDepth: 3 },
      )

      expect(result).toStrictEqual({
        child: { child: { child: { child: { replaced: true } } } },
      })
    })

    it('does not offer an array at the boundary to the replacer', () => {
      const seen: object[] = []
      // The boundary object at depth 3 is an array.
      const input = { child: { child: { child: [{ leaf: 1 }] } } }

      deepTransform(
        input,
        (obj) => {
          seen.push(obj)
          return undefined
        },
        { maxRecursionDepth: 3 },
      )

      // The array itself is never passed to the replacer; its object child is.
      expect(seen).not.toContainEqual([{ leaf: 1 }])
      expect(seen).toContainEqual({ leaf: 1 })
    })
  })

  describe('own-enumerable properties only', () => {
    // Both transform paths must iterate own-enumerable properties only, never
    // the prototype chain (the recursive path uses Object.keys, matching
    // buildStackFrame in the iterative path). maxRecursionDepth: 0 forces the
    // iterative path; the default keeps the recursive one.
    const paths: [label: string, maxRecursionDepth: number | undefined][] = [
      ['recursive', undefined],
      ['iterative', 0],
    ]

    for (const [label, maxRecursionDepth] of paths) {
      it(`ignores inherited enumerable properties (${label} path)`, () => {
        const proto = { inherited: { $special: true } }
        const input = Object.create(proto) as Record<string, unknown>
        input.own = { keep: true }

        const result = deepTransform(
          input,
          (obj) => {
            if ('$special' in obj) return { replaced: true }
          },
          { maxRecursionDepth },
        ) as Record<string, unknown>

        // The inherited property is never pulled into the output as an own
        // property, so the inherited special value is never transformed.
        expect(Object.hasOwn(result, 'inherited')).toBe(false)
        expect(result.own).toStrictEqual({ keep: true })
      })
    }
  })

  describe('array length limits', () => {
    it('enforces maxContainerLength option', () => {
      const longArray = Array.from({ length: 51 }, (_, i) => i)
      const input = { items: longArray }

      expect(() =>
        deepTransform(input, noop, { maxContainerLength: 50 }),
      ).toThrow('Array is too long')
    })

    it('allows arrays at the limit', () => {
      const array = Array.from({ length: 50 }, (_, i) => i)
      const input = { items: array }

      expect(() =>
        deepTransform(input, noop, { maxContainerLength: 50 }),
      ).not.toThrow()
    })
  })

  describe('object entry limits', () => {
    it('enforces maxContainerLength option', () => {
      const largeObject: Record<string, number> = {}
      for (let i = 0; i < 51; i++) {
        largeObject[`key${i}`] = i
      }
      const input = { data: largeObject }

      expect(() =>
        deepTransform(input, noop, { maxContainerLength: 50 }),
      ).toThrow('Object has too many entries')
    })

    it('allows objects at the limit', () => {
      const object: Record<string, number> = {}
      for (let i = 0; i < 50; i++) {
        object[`key${i}`] = i
      }
      const input = { data: object }

      expect(() =>
        deepTransform(input, noop, { maxContainerLength: 50 }),
      ).not.toThrow()
    })
  })

  describe('allowNonSafeIntegers option', () => {
    it('allows non-integers when allowNonSafeIntegers is true', () => {
      const input = { value: 123.456, nested: { pi: 3.14159 } }
      const result = deepTransform(input, noop, {
        allowNonSafeIntegers: true,
      })
      expect(result).toStrictEqual({ value: 123.456, nested: { pi: 3.14159 } })
    })

    it('rejects non-integers when allowNonSafeIntegers is false', () => {
      const input = { value: 123.456 }
      expect(() =>
        deepTransform(input, noop, { allowNonSafeIntegers: false }),
      ).toThrow('Invalid number (got 123.456)')
    })

    it('rejects non-safe integers when allowNonSafeIntegers is false', () => {
      const input = { value: Number.MAX_SAFE_INTEGER + 1 }
      expect(() =>
        deepTransform(input, noop, { allowNonSafeIntegers: false }),
      ).toThrow('Invalid number')
    })

    it('allows safe integers when allowNonSafeIntegers is false', () => {
      const input = { value: 42, nested: { count: -100 } }
      const result = deepTransform(input, noop, {
        allowNonSafeIntegers: false,
      })
      expect(result).toStrictEqual({ value: 42, nested: { count: -100 } })
    })
  })

  describe('circular reference detection', () => {
    const options: DeepTransformOptions = {
      maxNestedLevels: Infinity,
    }

    it('detects circular references in objects at depth 50', () => {
      const obj: any = { value: 1 }

      // Build a chain of 50 nested objects
      let current = obj
      for (let i = 0; i < 50; i++) {
        current.next = { value: i }
        current = current.next
      }
      // Create circular reference
      current.next = obj

      expect(() => deepTransform(obj, noop, options)).toThrow(
        'Circular reference detected',
      )
    })

    it('detects circular references in arrays at depth 50', () => {
      const arr: any[] = [1]

      // Build a chain of 50 nested arrays
      let current = arr
      for (let i = 0; i < 50; i++) {
        const next = [i]
        current.push(next)
        current = next
      }
      // Create circular reference
      current.push(arr)
      expect(() => deepTransform(arr, noop, options)).toThrow(
        'Circular reference detected',
      )
    })

    it('detects circular reference to intermediate parent', () => {
      const root: any = { level: 0 }
      let current = root

      // Build chain of 50 levels
      for (let i = 1; i <= 50; i++) {
        current.child = { level: i }
        current = current.child
      }

      // Reference an intermediate parent (level 25)
      let intermediate = root
      for (let i = 0; i < 25; i++) {
        intermediate = intermediate.child
      }
      current.circular = intermediate

      expect(() => deepTransform(root, noop, options)).toThrow(
        'Circular reference detected',
      )
    })

    it('allows repeated references to same object (not circular)', () => {
      const shared = { shared: 'value' }
      const input = {
        ref1: shared,
        ref2: shared,
        nested: { ref3: shared },
      }

      // This should not throw - it's not a circular reference
      const result = deepTransform(input, noop)
      expect(result).toStrictEqual({
        ref1: { shared: 'value' },
        ref2: { shared: 'value' },
        nested: { ref3: { shared: 'value' } },
      })
    })

    test.each<{ copyMode: CopyMode }>([
      { copyMode: 'lazy' },
      { copyMode: 'always' },
      { copyMode: 'mutate' },
    ])(
      'detects circular references through copied frames ($copyMode)',
      ({ copyMode }) => {
        // The transformed sibling causes every frame of the cycle to hold a copy
        const obj: any = { special: { $special: true } }
        obj.self = obj

        expect(() =>
          deepTransform(
            obj,
            (o) => ('$special' in o ? { replaced: true } : undefined),
            { ...options, maxRecursionDepth: 0, copyMode },
          ),
        ).toThrow('Circular reference detected')
      },
    )

    it('reports path in circular reference error', () => {
      const obj: any = { data: { value: 1 } }
      let current = obj.data

      for (let i = 0; i < 50; i++) {
        current.next = { value: i }
        current = current.next
      }
      current.circular = obj.data

      expect(() => deepTransform(obj, noop, options)).toThrow(
        'Circular reference detected',
      )
    })
  })

  describe('copyMode option', () => {
    const replacer = (obj: object) =>
      '$special' in obj ? { replaced: true } : undefined

    const buildInput = (): any => ({
      special: { $special: true },
      untouched: { array: [1, 2], object: {} },
      list: [{ $special: true }, [], { c: 'x' }],
      removed: undefined,
    })

    const expected = {
      special: { replaced: true },
      untouched: { array: [1, 2], object: {} },
      list: [{ replaced: true }, [], { c: 'x' }],
    }

    // All the arrays and objects reachable from value (including value)
    const containersOf = (value: unknown, acc = new Set<object>()) => {
      if (typeof value === 'object' && value !== null && !acc.has(value)) {
        acc.add(value)
        for (const child of Object.values(value)) containersOf(child, acc)
      }
      return acc
    }

    describe.each([
      { note: 'recursive', maxRecursionDepth: Infinity },
      { note: 'iterative', maxRecursionDepth: 0 },
      { note: 'recursion→iteration boundary', maxRecursionDepth: 1 },
    ])('$note', ({ maxRecursionDepth }) => {
      it('only copies the transformed branches by default', () => {
        const input = buildInput()
        const result: any = deepTransform(input, replacer, {
          maxRecursionDepth,
        })

        expect(result).toStrictEqual(expected)
        expect(input).toStrictEqual(buildInput())
        expect(result).not.toBe(input)
        expect(result.list).not.toBe(input.list)
        expect(result.untouched).toBe(input.untouched)
        expect(result.list[1]).toBe(input.list[1])
        expect(result.list[2]).toBe(input.list[2])
      })

      it('copies every container in "always" mode', () => {
        const input = buildInput()
        const result = deepTransform(input, replacer, {
          maxRecursionDepth,
          copyMode: 'always',
        })

        expect(result).toStrictEqual(expected)
        expect(input).toStrictEqual(buildInput())

        const inputContainers = containersOf(input)
        for (const container of containersOf(result)) {
          expect(inputContainers.has(container)).toBe(false)
        }
      })

      it('copies every container in "always" mode, without transformations', () => {
        const input = { untouched: { array: [1, [2]], object: {} }, list: [] }
        const result = deepTransform(input, noop, {
          maxRecursionDepth,
          copyMode: 'always',
        })

        expect(result).toStrictEqual(input)

        const inputContainers = containersOf(input)
        for (const container of containersOf(result)) {
          expect(inputContainers.has(container)).toBe(false)
        }
      })

      it('transforms the input in place in "mutate" mode', () => {
        const input = buildInput()
        const inputContainers = containersOf(input)

        const result = deepTransform(input, replacer, {
          maxRecursionDepth,
          copyMode: 'mutate',
        })

        expect(result).toBe(input)
        expect(result).toStrictEqual(expected)

        // Only the replacer's results are new containers
        const newContainers = [...containersOf(result)].filter(
          (container) => !inputContainers.has(container),
        )
        expect(newContainers).toStrictEqual([
          { replaced: true },
          { replaced: true },
        ])
      })
    })
  })

  describe('undefined handling', () => {
    it('rejects undefined in arrays', () => {
      const input = [1, undefined as any, 3]
      expect(() => deepTransform(input, noop)).toThrow(TypeError)
    })

    it('removes undefined properties from objects', () => {
      const input = { a: 1, b: undefined as any, c: 3 }
      const result = deepTransform(input, noop)
      expect(result).toStrictEqual({ a: 1, c: 3 })
      expect(result).not.toHaveProperty('b')
    })

    it('removes undefined from nested objects', () => {
      const input = {
        outer: { a: 1, b: undefined as any },
        keep: 'this',
      }
      const result = deepTransform(input, noop)
      expect(result).not.toBe(input) // Object was copied
      expect(result).toStrictEqual({
        outer: { a: 1 },
        keep: 'this',
      })
    })
  })
})
