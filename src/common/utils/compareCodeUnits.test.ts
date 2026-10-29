import { expect, it } from 'vitest'
import { compareCodeUnits } from './compareCodeUnits'

it.each<[string, string, number]>([
  ['', '', 0],
  ['same', 'same', 0],
  ['', 'a', -1],
  ['a', 'aa', -1],
  ['aa', 'a', 1],
  ['Z', 'a', -1],
  ['\u{10000}', '\uE000', -1],
  ['\uE000', '\u{10000}', 1],
  ['e\u0301', '\u00e9', -1],
])('compares %j and %j by UTF-16 code units as %i', (a, b, expected) => {
  expect(compareCodeUnits(a, b)).toBe(expected)
})
