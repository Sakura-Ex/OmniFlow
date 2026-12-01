/** Preserve an Error message or the string representation of any other value.
 * @param error - Value reported by a failing operation.
 * @returns Unmodified message or string representation.
 */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
