import { describe, expect, test } from 'vitest'
import { utf8FromBytes } from './utf8-from-bytes.js'

describe(utf8FromBytes, () => {
  test.each([
    '',
    '\0\0',
    '\0\0\0',
    '\0\0\0\0',
    '__',
    'é',
    'àç',
    '\0éàç',
    '```\x1b',
    'aaa',
    'Hello, World!',
    '😀😃😄😁😆😅😂🤣😊😇',
    '👩‍💻👨‍💻👩‍🔬👨‍🔬👩‍🚀👨‍🚀',
    '🌍🌎🌏🌐🪐🌟✨⚡🔥💧',
  ])('decodes "%s"', (string) => {
    const buffer = Buffer.from(string, 'utf8')
    const decoded = utf8FromBytes(buffer)
    expect(decoded).toBe(string)
  })

  // @NOTE Not in the test.each() above, where it would be the test name
  test('decodes 10MB', () => {
    const string = '🐩'.repeat(10_000_000 / 4)
    const decoded = utf8FromBytes(Buffer.from(string, 'utf8'))
    expect(decoded).toBe(string)
  })

  test('replaces invalid UTF-8 with U+FFFD', () => {
    const buffer = Buffer.from([0x61, 0xff, 0x62])
    expect(utf8FromBytes(buffer)).toBe('a�b')
  })

  test('keeps a leading byte order mark', () => {
    const buffer = Buffer.from([0xef, 0xbb, 0xbf, 0x61])
    expect(utf8FromBytes(buffer)).toBe('﻿a')
  })
})
