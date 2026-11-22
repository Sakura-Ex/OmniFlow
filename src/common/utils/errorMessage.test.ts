import { describe, expect, it } from 'vitest'
import { errorMessage } from './errorMessage'

describe('error message conversion', () => {
  const cases: Array<{ value: unknown; expected: string }> = [
    { value: new Error('validation failed'), expected: 'validation failed' },
    { value: new TypeError('invalid input'), expected: 'invalid input' },
    { value: new Error(''), expected: '' },
    { value: 'operation failed', expected: 'operation failed' },
    { value: '', expected: '' },
    { value: undefined, expected: 'undefined' },
    { value: null, expected: 'null' },
    { value: 42, expected: '42' },
    { value: false, expected: 'false' },
    { value: Symbol('failure'), expected: 'Symbol(failure)' },
    { value: { message: 'plain object' }, expected: '[object Object]' },
    {
      value: {
        /**
         * Simulate conversion of an external error to text.
         * @returns Error text for the successful conversion case.
         */
        toString: () => 'external failure',
      },
      expected: 'external failure',
    },
  ]

  it.each(cases)(
    'preserves the existing message representation: $expected',
    ({ value, expected }) => {
      expect(errorMessage(value)).toBe(expected)
    },
  )

  it('propagates a failure to convert a non-Error value to a string', () => {
    const failure = new Error('conversion failed')
    const value = {
      /** Simulate an external error that throws during string conversion. */
      toString() {
        throw failure
      },
    }
    expect(() => errorMessage(value)).toThrow(failure)
  })
})
