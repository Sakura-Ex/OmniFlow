import { describe, expect, it } from 'vitest'
import { createQuantityFormatter } from './format'

describe('comparison quantity formatting', () => {
  it('preserves small nonzero quantities using six significant digits', () => {
    const format = createQuantityFormatter('en-US')
    expect(format(0.000123456)).toBe('0.000123456')
    expect(format(1.23456789e-12)).toBe('0.00000000000123457')
    expect(format(-0.000123456)).toBe('-0.000123456')
  })

  it('bounds large-number precision and uses the explicit presentation locale', () => {
    expect(createQuantityFormatter('en-US')(123456789)).toBe('123,457,000')
    expect(createQuantityFormatter('de-DE')(1234.56789)).toBe('1.234,57')
  })

  it('presents negative zero as zero without suppressing small negatives', () => {
    const format = createQuantityFormatter('en-US')
    expect(format(-0)).toBe('0')
    expect(format(0)).toBe('0')
    expect(format(-1e-12)).toBe('-0.000000000001')
  })
})
