/** Compare strings lexicographically by UTF-16 code units, without locale collation or normalization.
 * @param a - Left string.
 * @param b - Right string.
 * @returns Negative, zero or positive one for ascending order, including equal strings.
 */
export function compareCodeUnits(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0
}
