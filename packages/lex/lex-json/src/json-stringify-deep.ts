import type { JsonValue } from './json.js'
import {
  type ArrayFrame,
  type ObjectFrame,
  Stack,
  type StackOptions,
} from './lib/stack.js'

const OMIT = Symbol('OMIT')
const NESTED = Symbol('NESTED')

export type JsonStringifyDeepOptions = Required<
  Omit<StackOptions, 'copyMode'>
> & {
  /**
   * AT Protocol spec does not allow numbers outside of the safe integer range
   * (-(2^53 - 1) to 2^53 - 1)). This options allows to disable the check for
   * safe integers, which can be useful for processing data in "non-strict"
   * mode. Note that setting this to `true` will also allow non-safe integers
   * (floats) to be serialized.
   */
  allowNonSafeIntegers: boolean
}

type RawFrame = Readonly<{
  type: 'raw'
  string: string
}>

const CLOSE_BRACKET_FRAME: RawFrame = Object.freeze({
  type: 'raw',
  string: ']',
})
const CLOSE_BRACE_FRAME: RawFrame = Object.freeze({ type: 'raw', string: '}' })

// Members (array elements and object properties) are only read when their
// frame is popped, so that values (getters) and toJSON() methods are evaluated
// in the same depth-first, first-to-last order as JSON.stringify() would.

type ElementFrame = {
  type: 'element'
  holder: ArrayFrame
  index: number
}

type PropertyFrame = {
  type: 'property'
  holder: ObjectState
  index: number
}

type ObjectState = {
  frame: ObjectFrame
  /** Whether a property was written (properties can be omitted) */
  written: boolean
}

/**
 * A custom JSON stringifier that can handle deeply nested structures without
 * hitting call stack limits. It uses an iterative approach with an explicit
 * stack to traverse the input structure.
 *
 * This function is designed to handle JSON values that may be deeply nested,
 * which can cause `JSON.stringify` to throw a `RangeError` due to exceeding the
 * maximum call stack size. By using an iterative approach, this function can
 * serialize structures with much greater depth without crashing.
 */
export function jsonStringifyDeep(
  input: JsonValue,
  options: JsonStringifyDeepOptions,
): string {
  // Handle primitives and special types at the root level
  const valueJson = toJSON(input)
  const valueEnc = encodePrimitive(valueJson, options)

  if (valueEnc !== NESTED) {
    if (valueEnc === OMIT) {
      // @NOTE That JSON.stringify(undefined) returns undefined (although it is
      // not typed as such in TypeScript, and not valid JSON). We disallow this
      // since it is not a valid JSON value and is likely an error in the input
      // data.
      throw new TypeError('Invalid undefined value')
    }
    return valueEnc
  }

  const stack = Stack.from<RawFrame | ElementFrame | PropertyFrame>(
    valueJson as Record<string, unknown>,
    options,
  )

  // @NOTE bench have shown that concatenating strings is faster than pushing to
  // an array and joining at the end.
  let result = ''

  // The idea of this loop is to move items from the stack to the result string
  // by browsing the input structure with a depth-first traversal. When we
  // encounter an object or array, we push a frame for each of its members onto
  // the stack (after adding the opening bracket/brace). The stack is a
  // "last-in-first-out" structure, so we push the members in reverse order to
  // ensure they are processed in the correct order.
  for (const frame of stack) {
    switch (frame.type) {
      case 'raw': {
        result += frame.string
        break
      }
      case 'array': {
        const { length } = frame.input
        if (length === 0) {
          result += '[]'
          break
        }

        result += '['
        stack.push(CLOSE_BRACKET_FRAME)
        for (let index = length - 1; index >= 0; index--) {
          stack.push({ type: 'element', holder: frame, index })
        }
        break
      }
      case 'object': {
        const { length } = frame.keys
        if (length === 0) {
          result += '{}'
          break
        }

        result += '{'
        stack.push(CLOSE_BRACE_FRAME)
        const holder: ObjectState = { frame, written: false }
        for (let index = length - 1; index >= 0; index--) {
          stack.push({ type: 'property', holder, index })
        }
        break
      }
      case 'element': {
        const { holder, index } = frame
        const valueJson = toJSON(holder.input[index], index)
        const valueEnc = encodePrimitive(valueJson, options)

        if (index > 0) result += ','

        if (valueEnc === NESTED) {
          stack.pushNested(valueJson as Record<string, unknown>, {
            frame: holder,
            index,
          })
        } else if (valueEnc === OMIT) {
          // JSON.stringify replaces undefined/function/symbol values in arrays
          // with null
          result += 'null'
        } else {
          result += valueEnc
        }
        break
      }
      case 'property': {
        const { holder, index } = frame
        const key = holder.frame.keys[index]
        const valueJson = toJSON(holder.frame.input[key], key)
        const valueEnc = encodePrimitive(valueJson, options)

        // JSON.stringify omits properties with undefined/function/symbol
        // values, so we skip them entirely
        if (valueEnc === OMIT) break

        if (holder.written) result += ','
        else holder.written = true

        result += `${JSON.stringify(key)}:`

        if (valueEnc === NESTED) {
          stack.pushNested(valueJson as Record<string, unknown>, {
            frame: holder.frame,
            index,
          })
        } else {
          result += valueEnc
        }
        break
      }
    }
  }

  return result
}

/**
 * Applies the `toJSON()` step of JSON.stringify(): the method is read once, and
 * called with the key of the member (`''` for the root value, the index for
 * array elements).
 */
function toJSON(value: unknown, key?: string | number): unknown {
  if (value !== null) {
    switch (typeof value) {
      case 'bigint':
      case 'function':
      case 'object': {
        const method = (value as { toJSON?: unknown }).toJSON
        if (typeof method === 'function') {
          return method.call(
            value,
            typeof key === 'number' ? String(key) : (key ?? ''),
          )
        }
      }
    }
  }

  return value
}

/**
 * Encodes a value into either a JSON string (for primitives) or
 * indicates it needs further processing (for complex types).
 * Note: toJSON() should already be applied before calling this function.
 */
function encodePrimitive(
  value: unknown,
  options: JsonStringifyDeepOptions,
): string | typeof OMIT | typeof NESTED {
  switch (typeof value) {
    case 'object':
      if (value === null) return 'null'
      // Input is an object or array that needs further processing.
      return NESTED
    case 'number':
      if (Number.isSafeInteger(value)) return String(value)
      if (options.allowNonSafeIntegers) return JSON.stringify(value)
      throw new TypeError(`Invalid number (got ${value})`)
    case 'string':
      return JSON.stringify(value)
    case 'boolean':
      return value ? 'true' : 'false'
    case 'undefined':
    case 'symbol':
    case 'function':
      // Return sentinel to indicate this property should be omitted
      // (matching JSON.stringify behavior for object properties)
      return OMIT
    default:
      throw new TypeError(`Do not know how to serialize a ${typeof value}`)
  }
}
