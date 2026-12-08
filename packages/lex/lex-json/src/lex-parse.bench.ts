import { describe, test } from 'vitest'
import type { JsonValue } from './json.js'
import { type LexParseOptions, lexParse } from './lex-parse.js'
import { parseSpecialJsonObject } from './special-objects.js'

describe.each([
  {
    name: 'small object',
    json: JSON.stringify({
      $type: 'app.bsky.feed.post',
      text: 'Hello world! 👋',
      createdAt: '2024-01-01T00:00:00Z',
    }),
  },
  {
    name: 'simple mixed structure',
    json: JSON.stringify({
      cid: {
        $link: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
      },
      bytes: {
        $bytes: 'nFERjvLLiw9qm45JrqH9QTzyC2Lu1Xb4ne6+sBrCzI0',
      },
      blob: {
        $type: 'blob',
        ref: {
          $link: 'bafkreig77vqcdozl2wyk6z3cscaj5q5fggi53aoh64fewkdiri3cdauyn4',
        },
        mimeType: 'image/jpeg',
        size: 10000,
      },
      nested: {
        array: [
          {
            number: 42,
            string: 'hello world',
            bool: true,
            null: null,
          },
        ],
        string: 'Hello 世界! 🌍🌎🌏 Ñoño',
        createdAt: '2024-01-01T00:00:00Z',
      },
    }),
  },
  {
    name: 'large payload',
    json: JSON.stringify({
      items: Array.from({ length: 25 }, (_, i) => ({
        id: i,
        name: `Item ${i}`,
        longUnicode:
          'Lorem ipsum dolor sit amet, consectetur adipiscing elit 🤩.\n'.repeat(
            2,
          ),
        tags: ['tag1', 'tag2', 'tag3'],
        bytes: {
          $bytes: Buffer.from(`This is some byte data for item ${i}`).toString(
            'base64',
          ),
        },
        cid: {
          $link: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
        },
        metadata: {
          created: '2024-01-01T00:00:00Z',
          count: i * 10,
          nested: {
            flag: i % 2 === 0,
            values: [i, i * 2, i * 3],
          },
          items: Array.from({ length: 5 }, (_, j) => ({
            id: `${i}-${j}`,
            value: `Value ${i}-${j}`,
          })),
        },
      })),
    }),
  },
])('$name', ({ json }) => {
  // This benchmark compares the performance of two implementations of
  // lexParse:
  // - One that uses a reviver function with JSON.parse to directly parse special
  //   objects and handle numbers (lexParse with reviver)
  // - One that first parses JSON to a plain JS object and then converts it to
  //   LexValue using jsonToLex (lexParse with jsonToLex)
  test('lexParse vs. lexParseReviver', async ({ bench }) => {
    await bench.compare(
      bench(lexParse, () => lexParse(json)),
      bench(lexParseReviver, () => lexParseReviver(json)),
    )
  })
})

describe('deeply nested structure', () => {
  // 200,000 levels: beyond the default nesting limit (lifted here), and beyond
  // what a JSON.parse() reviver can walk without overflowing the call stack,
  // so lexParse is benchmarked on its own.
  const jsonString = '[{"e":'.repeat(100_000) + '"deep"' + '}]'.repeat(100_000)
  const options: LexParseOptions = { maxNestedLevels: Infinity }

  test('lexParse', async ({ bench }) => {
    await bench(lexParse, () => {
      lexParse(jsonString, options)
    }).run()
  })
})

function lexParseReviver(
  input: string,
  options: LexParseOptions = { strict: true },
) {
  return JSON.parse(input, (key: string, value: JsonValue) => {
    switch (typeof value) {
      case 'object':
        if (value === null) return null
        if (Array.isArray(value)) return value
        return parseSpecialJsonObject(value, options) ?? value
      case 'number':
        if (Number.isSafeInteger(value)) return value
        if (options && options.strict === false) return value
        throw new TypeError(`Invalid non-integer number: ${value}`)
      default:
        return value
    }
  })
}
