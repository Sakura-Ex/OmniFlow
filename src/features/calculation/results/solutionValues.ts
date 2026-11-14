/** Bind solved values to the column count of the compiled request.
 * @param values - Values in solver column order.
 * @param columnCount - Number of variables in the compiled request.
 * @returns Read the own value at a compiled column, throwing if it is missing.
 */
export function createSolutionValueReader(
  values: readonly number[],
  columnCount: number,
): (column: number) => number {
  if (values.length !== columnCount)
    throw new Error(
      `Solution vector has ${values.length} values for ${columnCount} compiled columns`,
    )
  return column => {
    const value =
      Number.isInteger(column) &&
      column >= 0 &&
      column < columnCount &&
      Object.hasOwn(values, column)
        ? values[column]
        : undefined
    if (value === undefined) throw new Error(`Solution value is missing at column ${column}`)
    return value
  }
}
