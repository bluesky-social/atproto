import { describe, test } from 'vitest'
import type { LexValue } from '@atproto/lex-data'
import {
  type CopyMode,
  type JsonToLexOptions,
  type JsonValue,
  jsonToLex,
  lexParse,
  lexToJson,
} from '@atproto/lex-json'

// Run with:
//
//   pnpm run build && pnpm exec vitest bench --run deep-transform \
//     --experimental.viteModuleRunner=false
//
// This benchmark imports the built package (not the sources) and should be run
// without Vite's module runner, which turns every cross-module access into a
// getter call. Those getters would otherwise dominate the measurements (see
// https://vitest.dev/guide/benchmarking#module-runner-overhead).
//
// Every benchmark gets a fresh input on each iteration (built in `beforeEach`,
// outside of the measured time) so that results stay comparable when the
// transformation is allowed to mutate its input.

const copyModes: CopyMode[] = ['lazy', 'always', 'mutate']

const datasets: {
  name: string
  data: JsonValue
  options?: JsonToLexOptions
}[] = [
  {
    name: 'small object',
    data: {
      $type: 'app.bsky.feed.post',
      text: 'Hello world! 👋',
      createdAt: '2024-01-01T00:00:00Z',
    },
  },
  {
    name: 'simple mixed structure',
    data: {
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
        array: [{ number: 42, string: 'hello world', bool: true, null: null }],
        string: 'Hello 世界! 🌍🌎🌏 Ñoño',
        createdAt: '2024-01-01T00:00:00Z',
      },
    },
  },
  {
    name: 'large structure',
    data: buildLargeStructure(true),
  },
  {
    name: 'large structure (iterative)',
    data: buildLargeStructure(true),
    options: { maxRecursionDepth: 0 },
  },
  {
    name: 'large structure (no special objects)',
    data: buildLargeStructure(false),
  },
  {
    name: 'deeply nested structure',
    data: buildDeeplyNestedStructure(),
    options: { maxNestedLevels: 100_000 },
  },
]

describe.each(datasets)('$name', ({ data, options }) => {
  const json = JSON.stringify(data)

  test('jsonToLex', async ({ bench }) => {
    let input: JsonValue
    const beforeEach = () => {
      input = JSON.parse(json)
    }

    await bench.compare(
      ...copyModes.map((copyMode) => {
        const opts = { ...options, copyMode }
        return bench(`jsonToLex (${copyMode})`, { beforeEach }, () => {
          jsonToLex(input, opts)
        })
      }),
    )
  })

  test('lexToJson', async ({ bench }) => {
    let input: LexValue
    const beforeEach = () => {
      input = jsonToLex(JSON.parse(json), options)
    }

    await bench.compare(
      ...copyModes.map((copyMode) => {
        const opts = { ...options, copyMode }
        return bench(`lexToJson (${copyMode})`, { beforeEach }, () => {
          lexToJson(input, opts)
        })
      }),
    )
  })

  test('lexParse', async ({ bench }) => {
    // lexParse() uses the "mutate" copy mode. Compare it with the "lazy" mode it
    // used before that option existed.
    const lazyOptions: JsonToLexOptions = { ...options, copyMode: 'lazy' }

    await bench.compare(
      bench('lexParse', () => {
        lexParse(json, options)
      }),
      bench('lexParse (lazy)', () => {
        jsonToLex(JSON.parse(json), lazyOptions)
      }),
    )
  })
})

function buildLargeStructure(withSpecialObjects: boolean): JsonValue {
  return {
    items: Array.from({ length: 25 }, (_, i) => ({
      id: i,
      name: `Item ${i}`,
      longUnicode:
        'Lorem ipsum dolor sit amet, consectetur adipiscing elit 🤩.\n'.repeat(
          3,
        ),
      tags: ['tag1', 'tag2', 'tag3'],
      ...(withSpecialObjects && {
        bytes: {
          $bytes: Buffer.from(`This is some byte data for item ${i}`).toString(
            'base64',
          ),
        },
        cid: {
          $link: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
        },
      }),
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
  }
}

function buildDeeplyNestedStructure(): JsonValue {
  let current: JsonValue = { level: 0 }
  for (let i = 1; i <= 50_000; i++) {
    current = { level: i, nested: current }
    if (i === 10_000) current.bytes = { $bytes: 'dGVzdA==' }
  }
  return current
}
