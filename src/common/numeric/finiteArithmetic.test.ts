import { describe, expect, it } from 'vitest'
import { multiplyFinite, divideFinite, powIntegerFinite, sumFinite } from './finiteArithmetic'

/** Enumerate input orders to verify that rounding does not depend on arrival order.
 * @param values - Contributions to reorder.
 * @returns Every permutation, including the empty sequence.
 */
function permutations(values: number[]): number[][] {
  return values.length === 0
    ? [[]]
    : values.flatMap((value, i) =>
        permutations(values.filter((_, j) => i !== j)).map(rest => [value, ...rest]),
      )
}

describe('finite binary64 arithmetic', () => {
  it('rejects nonzero products, quotients and powers rounded to zero', () => {
    expect(() => multiplyFinite(1e-200, 1e-200)).toThrow(/underflow/)
    expect(() => divideFinite(1e-200, 1e200)).toThrow(/underflow/)
    expect(() => powIntegerFinite(1e-200, 2)).toThrow(/underflow/)
  })
  it('keeps real zero and subnormal results', () => {
    expect(multiplyFinite(0, 1e-200)).toBe(0)
    expect(divideFinite(0, 1e200)).toBe(0)
    expect(multiplyFinite(Number.MIN_VALUE, 1)).toBe(Number.MIN_VALUE)
  })
  it.each([
    [0, 3, 0],
    [-0, 3, 0],
    [0, 0, 1],
    [-0, 0, 1],
    [2, -3, 0.125],
  ])('raises %s to integer power %s', (base, exponent, expected) => {
    expect(powIntegerFinite(base, exponent)).toBe(expected)
  })
  it('distinguishes invalid input, overflow and undefined division', () => {
    expect(() => multiplyFinite(Infinity, 0)).toThrow(/non-finite input/)
    expect(() => multiplyFinite(Number.MAX_VALUE, 2)).toThrow(/overflow/)
    expect(() => divideFinite(1, 0)).toThrow(/zero/)
    expect(() => powIntegerFinite(0, -1)).toThrow(/zero/)
    expect(() => powIntegerFinite(2, 0.5)).toThrow(/integer/)
  })
  it.each([
    [[-1e16, -1, 1e16], -1],
    [[1e16, 1, 1e-16, -1e16, -1], 1e-16],
    [[1, 2 ** -53, 2 ** -54], 1 + 2 ** -52],
    [[1, 2 ** -53], 1],
    [[1 + 2 ** -52, 2 ** -53], 1 + 2 ** -51],
    [[Number.MIN_VALUE, 1, -1], Number.MIN_VALUE],
    [[0.1, 0.2], 0.30000000000000004],
    [[1e16, -1e16], 0],
  ])('rounds the complete batch %j', (terms, expected) => {
    // All permutations test ordering independently of the implementation.
    for (const order of permutations(terms)) expect(sumFinite(order)).toBe(expected)
  })
  describe.each([1, -1])('rounding with sign %s', sign => {
    // Above 1, adjacent floats are 1 and 1 + 2^-52. Their exact midpoint is
    // 1 + 2^-53: adding/subtracting 2^-110 selects opposite neighbours, although
    // rounding the midpoint first loses that distinction. Negation is symmetric.
    it.each([
      ['above midpoint', 2 ** -53, 2 ** -110, 1 + 2 ** -52],
      ['exact midpoint (even neighbour)', 2 ** -53, 0, 1],
      ['below midpoint', 2 ** -53, -(2 ** -110), 1],
      ['below midpoint without a tie', 2 ** -54, 2 ** -110, 1],
      ['above midpoint without a tie', 3 * 2 ** -54, 2 ** -110, 1 + 2 ** -52],
    ])('%s retains the tiny tail in every input order', (_name, offset, tail, expected) => {
      for (const terms of permutations([sign, sign * offset, sign * tail])) {
        expect(sumFinite(terms)).toBe(sign * expected)
      }
    })
  })
  it('explicitly refuses an intermediate range overflow', () => {
    expect(() => sumFinite([Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE])).toThrow(
      /overflow/,
    )
  })
})
