// This module defines utilities for working with a nested data structures (like
// JSON). It includes the definition of a stack used for iterative traversal of
// nested structures (instead of recursion).
//
// The main purpose of this module is to support the implementation of
// `deepTransform` and `jsonStringifyDeep`, which need to traverse and
// transform deeply nested structures without hitting call stack limits.

import { validateMaxUtf8Length } from './validate-max-utf8-length.js'

/** @internal */
export type ArrayFrame = {
  type: 'array'
  depth: number
  parent?: ParentRef
  input: unknown[]
  copy: undefined | unknown[]
}

/** @internal */
export type ObjectFrame = {
  type: 'object'
  depth: number
  parent?: ParentRef
  input: { [key: string]: unknown }
  keys: readonly string[]
  copy: undefined | Record<string, unknown>
}

/** @internal */
export type ParentRef =
  { frame: ArrayFrame; index: number } | { frame: ObjectFrame; index: number }

/** @internal */
export type StackFrame = ArrayFrame | ObjectFrame

export type PathSegment = string | number

/**
 * How the containers of the input are copied when their content gets
 * transformed.
 *
 * @see {@link StackOptions.copyMode}
 */
export type CopyMode = 'lazy' | 'always' | 'mutate'

export type StackOptions = {
  /**
   * The maximum allowed depth of nested structures. If the input exceeds this
   * depth, an error will be thrown.
   *
   * @default `strict ? MAX_CBOR_NESTED_LEVELS : Infinity`
   */
  maxNestedLevels?: number
  /**
   * The maximum allowed length of arrays and objects. If the input exceeds this
   * length, an error will be thrown.
   *
   * @default `strict ? MAX_CBOR_CONTAINER_LEN : Infinity`
   */
  maxContainerLength?: number
  /**
   * The maximum allowed length of object keys (in UTF-8 bytes). If a key
   * exceeds this length, an error will be thrown.
   *
   * @default `strict ? MAX_CBOR_OBJECT_KEY_LEN : Infinity`
   */
  maxObjectKeyLen?: number

  /**
   * The initial nesting level of the input structure. This is used to calculate
   * the current nesting level when processing nested structures.
   *
   * @default 0
   */
  initialDepth?: number

  /**
   * Determines how the containers (arrays and objects) of the input are
   * copied when their content gets transformed:
   *
   * - `'lazy'`: only the containers holding a transformed value (and their
   *   ancestors) are copied. The input is left untouched and branches without
   *   transformations are shared between the input and the result.
   * - `'always'`: every container is copied. The input is left untouched and
   *   the result shares no array or object with it.
   * - `'mutate'`: no container is copied. The input is transformed in place
   *   (**mutated**) and returned. Only use this when the caller owns the
   *   input and will not use it afterwards (e.g. the result of
   *   `JSON.parse()`). A container reachable through several paths is
   *   visited once per path, the later visits seeing the values transformed
   *   by the first one.
   *
   * @default 'lazy'
   */
  copyMode?: CopyMode
}

/**
 * The {@link StackOptions} used by {@link Stack}: every limit must be provided,
 * while `copyMode` defaults to `'lazy'` (consumers that do not transform their
 * input, like `jsonStringifyDeep`, do not need to provide it).
 *
 * @internal
 */
export type ResolvedStackOptions = Required<Omit<StackOptions, 'copyMode'>> &
  Pick<StackOptions, 'copyMode'>

/**
 * A stack data structure for managing iterative traversal of nested JSON
 * structures. Encapsulates the stack operations and length/nesting factor
 * checking.
 *
 * @internal
 * @typeParam TCustom - A type for custom frames that can be pushed onto the stack
 */
export class Stack<TCustom = never> {
  static from<TCustom = never>(
    input: { [key: string]: unknown },
    options: ResolvedStackOptions,
  ): Stack<TCustom> {
    const root = buildStackFrame(input, undefined, options)
    return new Stack<TCustom>(root, options)
  }

  private readonly stack: (StackFrame | TCustom)[]

  constructor(
    private readonly root: StackFrame,
    private readonly options: ResolvedStackOptions,
  ) {
    this.stack = [root]
  }

  get result() {
    return this.root.copy ?? this.root.input
  }

  *[Symbol.iterator](): Generator<StackFrame | TCustom, void, unknown> {
    const { stack } = this
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      yield frame
    }
  }

  pop(): StackFrame | TCustom | undefined {
    return this.stack.pop()
  }

  push(frame: StackFrame | TCustom): void {
    this.stack.push(frame)
  }

  pushNested(input: { [key: string]: unknown }, parent: ParentRef): void {
    this.push(buildStackFrame(input, parent, this.options))
  }
}

export function buildStackFrame(
  input: { [key: string]: unknown },
  parent: undefined | ParentRef,
  options: ResolvedStackOptions,
): StackFrame {
  let depth: number

  if (parent) {
    if (parent.frame.depth >= options.maxNestedLevels) {
      throw new TypeError(`Input is too deeply nested`)
    }

    if (
      options.maxNestedLevels === Infinity &&
      parent.frame.depth > 0 &&
      parent.frame.depth % 256 === 0
    ) {
      // @NOTE Traversing the parentRef chain on every frame creation can add
      // significant overhead (O(n^2)) to processing large structures especially
      // when there are no cycles. Since lexicon data should never have cycles
      // (as it is impossible to represent cycles in JSON / CBOR), we perform
      // this check only if there is a risk of creating an infinite loop (i.e.
      // when maxNestedLevels is Infinity), and only at certain intervals (every
      // 256 frames) to avoid excessive overhead. Otherwise, we rely on the
      // nesting limit (see "if" statement above) to prevent infinite loops,
      // which should be sufficient for all data.

      // Check for circular reference by walking up the parent chain. The whole
      // chain must be walked: whether an ancestor was copied says nothing about
      // its input being part of a cycle (and copies are made up-front when
      // copyMode is not "lazy").
      let current: ParentRef | undefined = parent
      while (current) {
        if (current.frame.input === input) {
          throw new TypeError(`Circular reference detected`)
        }
        current = current.frame.parent
      }
    }

    depth = parent.frame.depth + 1
  } else {
    depth = options.initialDepth
  }

  // @NOTE undefined means "lazy"
  const { copyMode } = options

  if (Array.isArray(input)) {
    if (input.length > options.maxContainerLength) {
      throw new TypeError(`Array is too long (length ${input.length})`)
    }

    return {
      type: 'array',
      depth,
      parent,
      input,
      copy:
        copyMode === 'mutate'
          ? (input as unknown[])
          : copyMode === 'always'
            ? propagateCopy(parent, [...input])
            : undefined,
    }
  } else {
    if (Object.hasOwn(input, '__proto__')) {
      throw new TypeError(`Forbidden "__proto__" key`)
    }

    // @NOTE Object.keys() is used rather than Object.entries(): V8 only takes
    // Object.entries()'s fast path for objects whose shape (map) has an enum
    // cache, which Object.keys() and for..in initialize, but Object.entries()
    // does not. Benchmarks showed Object.entries() to be about 6x slower on
    // such objects (e.g. fresh JSON.parse() output), and only slightly faster
    // once the enum cache exists.
    const keys = Object.keys(input)

    if (keys.length > options.maxContainerLength) {
      throw new TypeError(`Object has too many entries (length ${keys.length})`)
    }

    if (options.maxObjectKeyLen !== Infinity) {
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index]
        if (!validateMaxUtf8Length(key, options.maxObjectKeyLen)) {
          const keyStr = `${JSON.stringify(key.slice(0, 10)).slice(0, -1)}\u2026"`
          throw new TypeError(`Object key is too long (${keyStr})`)
        }
      }
    }

    return {
      type: 'object',
      depth,
      parent,
      input,
      keys,
      copy:
        copyMode === 'mutate'
          ? (input as Record<string, unknown>)
          : copyMode === 'always'
            ? propagateCopy(parent, { ...input })
            : undefined,
    }
  }
}

/** @internal */
export function isArrayFrame<T extends { type: string }>(
  frame: T,
): frame is Extract<T, { type: 'array' }> {
  return frame.type === 'array'
}

/** @internal */
export function isObjectFrame<T extends { type: string }>(
  frame: T,
): frame is Extract<T, { type: 'object' }> {
  return frame.type === 'object'
}

/** @internal */
export function getCopy(frame: ArrayFrame): unknown[]
export function getCopy(frame: ObjectFrame): Record<string, unknown>
export function getCopy(frame: StackFrame): unknown {
  // @NOTE If ArrayFrame and ObjectFrame were implemented as classes, this
  // function could be implemented as a method on the base class, and we could
  // avoid the need for type guards. Benchmarks have shown that the type guards
  // based on the "type" property are faster than using "instanceof" checks on
  // class instances, so we use the functional approach here.
  if (isArrayFrame(frame)) {
    return (frame.copy ??= propagateCopy(frame.parent, [...frame.input]))
  } else {
    return (frame.copy ??= propagateCopy(frame.parent, { ...frame.input }))
  }
}

// When a transformation is applied to a value, we need to create a copy of all
// of its ancestors in the input structure, so that the transformation is
// applied immutably. This function performs that copying and returns the new
// value to use in place of the original transformed value. The `parent`
// argument is a reference to the parent frame in the stack, which contains the
// input object and the key/index of the current value being transformed.
function propagateCopy<T>(parent: ParentRef | undefined, newValue: T): T {
  let currentCopy: unknown = newValue
  let currentParent: ParentRef | undefined = parent

  // We need to propagate the copy up the parent chain, so that all ancestors of
  // the transformed node point to the new copy instead of the original input.
  // We stop once we reach a parent that already has a copy. Note that we cannot
  // use recursion here since the parent chain can be arbitrarily long (up to
  // the maxNestedLevels limit).
  while (currentParent) {
    if (currentParent.frame.copy != null) {
      if (isArrayFrame(currentParent.frame)) {
        currentParent.frame.copy[currentParent.index] = currentCopy
      } else {
        const key = currentParent.frame.keys[currentParent.index]
        currentParent.frame.copy[key] = currentCopy
      }

      // If the parent already has a copy, it means we've already propagated the
      // new value up to that point, so we can stop here since the rest of the
      // chain already points to the new copy.
      break
    }

    // We need to create a copy of the parent's input, and save the current
    // copy in the appropriate key/index, so that the parent frame now points to
    if (isArrayFrame(currentParent.frame)) {
      currentParent.frame.copy = currentParent.frame.input.slice()
      currentParent.frame.copy[currentParent.index] = currentCopy
    } else {
      currentParent.frame.copy = { ...currentParent.frame.input }
      const key = currentParent.frame.keys[currentParent.index]
      currentParent.frame.copy[key] = currentCopy
    }

    currentCopy = currentParent.frame.copy
    currentParent = currentParent.frame.parent
  }

  return newValue
}
