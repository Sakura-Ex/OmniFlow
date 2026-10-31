import { describe, expect, it } from 'vitest'
import { UtcDateTimeSchema } from './dateTime.schema'

describe('persisted UTC timestamps', () => {
  it.each([
    '2026-01-01T00:00Z',
    '2026-01-01T00:00:00Z',
    '2026-01-01T00:00:00.0001Z',
    '2024-02-29T23:59Z',
  ])('retains supported precision: %s', value => {
    expect(UtcDateTimeSchema.parse(value)).toBe(value)
  })
  it.each(['2026-02-29T00:00Z', '2026-01-01T24:00Z', '2026-01-01T00:00', '2026-01-01T00:00+01:00'])(
    'rejects invalid or non-UTC timestamp: %s',
    value => {
      expect(UtcDateTimeSchema.safeParse(value).success).toBe(false)
    },
  )
})
