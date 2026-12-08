import {
  MAX_CBOR_CONTAINER_LEN,
  MAX_CBOR_NESTED_LEVELS,
  MAX_CBOR_OBJECT_KEY_LEN,
} from '@atproto/lex-data'
import { MAX_RECURSION_DEPTH_DEFAULT } from './constants.js'
import {
  type CopyMode,
  Stack,
  type StackOptions,
  getCopy,
  isArrayFrame,
} from './lib/stack.js'
import { validateMaxUtf8Length } from './lib/validate-max-utf8-length.js'
import type { SpecialJsonObjectOptions } from './special-objects.js'

const OMIT = Symbol('OMIT')
const NESTED = Symbol('NESTED')

export type { CopyMode }

export type DeepTransformOptions = StackOptions &
  SpecialJsonObjectOptions & {
    /**
     * Maximum recursion depth before switching to an iterative implementation.
     * Set this only if you have either performances issues with the default
     * value, or your environment has a low call stack limit and you need to
     * support deeper nesting levels.
     *
     * Set to `0` or a negative value to disable recursion and use iterative
     * implementation for all levels of nesting. Set to `Infinity` to enable
     * recursion for all levels of nesting (might cause `RangeError: Maximum
     * call stack size exceeded` for deeply nested structures).
     *
     * This options is exposed so that servers can be tuned to allow deeper
     * nesting levels with better performances. For example, a Node.js server
     * could be started with `--stack-size=65500` to allow deeper recursion, and
     * then set `maxRecursionDepth` to a higher value (e.g. 10,000) to take
     * advantage of the better performance of the recursive implementation for
     * deeper nesting levels.
     *
     * @default MAX_RECURSION_DEPTH_DEFAULT
     */
    maxRecursionDepth?: number

    /**
     * @default !strict
     */
    allowNonSafeIntegers?: boolean
  }

/**
 * Recursively transforms a value by applying a replacer function to all nested
 * *objects*. If the replacer function returns a non-undefined value, that value
 * is used in place of the original (without further transformation of its
 * children). If the replacer function returns undefined, the original value is
 * used (after transforming its children).
 *
 * By default, if any transformation was applied to a branch of the nested input
 * structure, the function returns a new object/array with the transformations
 * applied (i.e. it does not mutate the original input). If no transformations
 * were applied, the original input is returned. This behavior can be changed
 * with the {@link DeepTransformOptions.copyMode copyMode} option.
 *
 * This function supports deeply nested structures that exceed the maximum call
 * stack size, by falling back to an iterative approach with an explicit stack
 * instead of recursion after a certain depth.
 *
 * The main purpose of this function if to transform data structures, without
 * hitting call stack limits, and (unless `copyMode` is `'mutate'`) without
 * mutating the original input.
 *
 * **IMPORTANT NOTE** the replacer should ALWAYS return a custom value for
 * non-plain objects (e.g. Cids, Blobs, etc.) to avoid traversing into them,
 * which can cause issues (cyclic references, copy of custom classes into plain
 * objects, etc.).
 *
 * @internal
 */
export function deepTransform(
  input: unknown,
  replacer: (child: object, context: TransformationContext) => unknown,
  {
    strict = false,
    allowNonSafeIntegers = !strict,
    maxNestedLevels = strict ? MAX_CBOR_NESTED_LEVELS : Infinity,
    maxContainerLength = strict ? MAX_CBOR_CONTAINER_LEN : Infinity,
    maxObjectKeyLen = strict ? MAX_CBOR_OBJECT_KEY_LEN : Infinity,
    maxRecursionDepth = MAX_RECURSION_DEPTH_DEFAULT,
    initialDepth = 0,
    copyMode = 'lazy',
  }: DeepTransformOptions = {},
): unknown {
  return deepTransformRecursive(input, replacer, {
    // State
    currentDepth: initialDepth,
    // Options
    copyMode,
    strict,
    allowNonSafeIntegers,
    maxNestedLevels,
    maxContainerLength,
    maxObjectKeyLen,
    maxRecursionDepth,
  })
}

type TransformationContext = {
  // State

  /**
   * depth is used to track the current nesting level during the
   * transformation, and then used as option for the Stack when switching to the
   * iterative implementation (this allows avoiding to create a new option
   * object every time we switch to the iterative implementation)
   */
  currentDepth: number

  // Options

  copyMode: CopyMode
  strict: boolean
  allowNonSafeIntegers: boolean
  maxRecursionDepth: number
  maxContainerLength: number
  maxNestedLevels: number
  maxObjectKeyLen: number
}

function deepTransformRecursive(
  input: unknown,
  replacer: (child: object, context: TransformationContext) => unknown,
  context: TransformationContext,
): unknown {
  switch (typeof input) {
    case 'object':
      if (input === null) return input
      break
    case 'number':
      if (context.allowNonSafeIntegers) return input
      if (Number.isSafeInteger(input)) return input
      throw new TypeError(`Invalid number (got ${input})`)
    case 'boolean':
    case 'string':
      return input
    default:
      throw new TypeError(`Invalid ${typeof input} input`)
  }

  // "input" is an object (or array)

  const isArray = Array.isArray(input)

  // Objects (never arrays) are offered to the replacer before the nesting limit
  // applies, as in the iterative path (see transformValue): once transformed,
  // special values (CID, Uint8Array, $link, $bytes, …) are leaves, as in CBOR.
  // This also covers an object at the recursion→iteration boundary, since the
  // iterative walker only applies the replacer to a frame's children, never to
  // its own root.
  if (!isArray) {
    const valueTransformed = replacer(input, context)
    if (valueTransformed !== undefined) {
      return valueTransformed
    }
  }

  if (context.currentDepth > context.maxNestedLevels) {
    throw new TypeError(`Input is too deeply nested`)
  } else if (context.currentDepth >= context.maxRecursionDepth) {
    // Switch to iterative implementation to handle deeper nesting levels
    // without hitting recursive call stack limits.
    return deepTransformIterative(
      input as Record<string, unknown>,
      replacer,
      context,
    )
  }

  // @NOTE In order to avoid un-necessary increasing the call stack depth, we
  // inline the logic for processing arrays and plain objects instead of
  // creating dedicated functions. This allows us to only increase the call
  // stack depth for actual nested structures, allowing us to handle deeper
  // nesting levels with the recursive implementation before switching to the
  // (slower) iterative one.

  if (isArray) {
    if (input.length > context.maxContainerLength) {
      throw new TypeError(`Array is too long (length ${input.length})`)
    }

    const { copyMode } = context

    context.currentDepth++

    let copy: unknown[] | undefined =
      copyMode === 'mutate'
        ? input
        : copyMode === 'always'
          ? [...input]
          : undefined // lazy

    for (let index = 0; index < input.length; index++) {
      const value = input[index]

      const valueTransformed = deepTransformRecursive(value, replacer, context)
      if (valueTransformed !== value) {
        copy ??= [...input]
        copy[index] = valueTransformed
      }
    }

    context.currentDepth--

    return copy ?? input
  } else {
    context.currentDepth++

    // @NOTE Iterate own enumerable keys via Object.keys rather than `for..in`
    // (which would also walk the prototype chain) or Object.entries (see
    // buildStackFrame in ./lib/stack.js), keeping the same iteration strategy
    // — and the same check ordering (length, then key) — as the iterative path.
    const keys = Object.keys(input)

    if (keys.length > context.maxContainerLength) {
      throw new TypeError(`Object has too many entries`)
    }

    const { copyMode } = context

    let copy: { [key: string]: unknown } | undefined =
      copyMode === 'mutate'
        ? (input as { [key: string]: unknown })
        : copyMode === 'always'
          ? { ...input }
          : undefined // lazy

    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]
      const value = (input as { [key: string]: unknown })[key]

      // Prevent prototype pollution
      if (key === '__proto__') {
        throw new TypeError(`Forbidden "__proto__" key`)
      }

      if (!validateMaxUtf8Length(key, context.maxObjectKeyLen)) {
        const keyStr = `${JSON.stringify(key.slice(0, 10)).slice(0, -1)}\u2026"`
        throw new TypeError(`Object key is too long (${keyStr})`)
      }

      // Ignore (strip) undefined values
      if (value === undefined) {
        copy ??= { ...input }
        delete copy[key]
      } else {
        const valueTransformed = deepTransformRecursive(
          value,
          replacer,
          context,
        )
        if (valueTransformed !== value) {
          copy ??= { ...input }
          copy[key] = valueTransformed
        }
      }
    }

    context.currentDepth--

    return copy ?? input
  }
}

function deepTransformIterative<TContext extends TransformationContext>(
  input: Record<string, unknown>,
  replacer: (child: object, context: TContext) => unknown,
  context: TContext,
): unknown {
  const stack = Stack.from(input, {
    initialDepth: context.currentDepth,
    maxContainerLength: context.maxContainerLength,
    maxNestedLevels: context.maxNestedLevels,
    maxObjectKeyLen: context.maxObjectKeyLen,
    copyMode: context.copyMode,
  })

  for (const frame of stack) {
    if (isArrayFrame(frame)) {
      const { input } = frame

      for (let index = 0; index < input.length; index++) {
        const value = input[index]

        const valueTransformed = transformValue(value, replacer, context)
        if (valueTransformed === NESTED) {
          stack.pushNested(value as Record<string, unknown>, { frame, index })
        } else if (valueTransformed === OMIT) {
          // Undefined values in arrays are not allowed by lex-data.
          throw new TypeError(`Invalid undefined value`)
        } else if (valueTransformed !== value) {
          // If the replacer returned a different value, store it in a copy.
          const copy = getCopy(frame)
          copy[index] = valueTransformed
        } else {
          // Leaf value that was not transformed, we can keep it as is.
        }
      }
    } else {
      // ObjectFrame
      const { input, keys } = frame

      for (let index = 0; index < keys.length; index++) {
        const key = keys[index]
        const value = input[key]

        const valueTransformed = transformValue(value, replacer, context)
        if (valueTransformed === NESTED) {
          stack.pushNested(value as Record<string, unknown>, { frame, index })
        } else if (valueTransformed === OMIT) {
          // Omit this property (undefined values should be removed)
          const copy = getCopy(frame)
          delete copy[key]
        } else if (valueTransformed !== value) {
          // If the replacer returned a different value, store it in a copy.
          const copy = getCopy(frame)
          copy[key] = valueTransformed
        } else {
          // Leaf value that was not transformed, we can keep it as is.
        }
      }
    }
  }

  return stack.result
}

function transformValue<TContext extends TransformationContext>(
  value: unknown,
  replacer: (child: object, context: TContext) => unknown,
  context: TContext,
): typeof NESTED | typeof OMIT | unknown {
  switch (typeof value) {
    case 'object': {
      if (value === null) return value
      if (Array.isArray(value)) return NESTED

      const valueTransformed = replacer(value, context)
      if (valueTransformed !== undefined) {
        return valueTransformed
      }

      // Input is an object or array that needs further processing.
      return NESTED
    }
    case 'number':
      if (context.allowNonSafeIntegers) return value
      if (Number.isSafeInteger(value)) return value
      throw new TypeError(`Invalid number (got ${value})`)
    case 'boolean':
    case 'string':
      return value
    case 'undefined':
      return OMIT
    default:
      throw new TypeError(`Invalid ${typeof value} value`)
  }
}
