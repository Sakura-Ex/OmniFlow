/**
 * Require a named fixture entry without hiding a missing array or record value.
 * @param value - Entry selected from a maintained fixture or test result.
 * @returns The existing entry, preserving object identity for mutations and assertions.
 */
export function fixtureValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected fixture entry to exist')
  return value
}
