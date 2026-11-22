/** Validate an operand while retaining the caller's operation context.
 * @param value - Binary64 operand.
 * @param context - Domain operation description.
 * @returns Finite operand.
 */
function operand(value: number, context: string): number {
  if (!Number.isFinite(value)) throw new Error(`${context}: non-finite input`)
  return value
}

/** Check range loss before the operands are discarded.
 * @param value - Rounded result.
 * @param nonzero - Whether the mathematical result must be nonzero.
 * @param context - Domain operation description.
 * @returns Finite result with canonical zero.
 */
function result(value: number, nonzero: boolean, context: string): number {
  if (!Number.isFinite(value)) throw new Error(`${context}: overflow`)
  if (value === 0 && nonzero) throw new Error(`${context}: underflow to zero`)
  return value === 0 ? 0 : value
}

/** Multiply with ordinary binary64 rounding, rejecting range loss.
 * @param a - First operand.
 * @param b - Second operand.
 * @param context - Domain operation description.
 * @returns Checked product.
 */
export function multiplyFinite(a: number, b: number, context = 'multiply'): number {
  operand(a, context)
  operand(b, context)
  return result(a * b, a !== 0 && b !== 0, context)
}

/** Divide with ordinary binary64 rounding, rejecting range loss.
 * @param a - Numerator.
 * @param b - Denominator.
 * @param context - Domain operation description.
 * @returns Checked quotient.
 */
export function divideFinite(a: number, b: number, context = 'divide'): number {
  operand(a, context)
  operand(b, context)
  if (b === 0) throw new Error(`${context}: division by zero`)
  return result(a / b, a !== 0, context)
}

/** Raise to a safe integer power with ordinary binary64 rounding.
 * @param a - Base.
 * @param exponent - Safe integer power.
 * @param context - Domain operation description.
 * @returns Checked power.
 */
export function powIntegerFinite(a: number, exponent: number, context = 'power'): number {
  operand(a, context)
  if (!Number.isSafeInteger(exponent))
    throw new Error(`${context}: exponent must be a safe integer`)
  if (a === 0 && exponent < 0) throw new Error(`${context}: division by zero`)
  return result(a ** exponent, a !== 0 || exponent === 0, context)
}

/** Sum binary64 inputs with retained roundoff and one final ties-to-even rounding.
 * Non-overlapping partials use FastTwoSum; the final half-ulp correction considers
 * remaining partials before rounding. Intermediate overflow is explicitly rejected,
 * even when later terms could cancel it. This sums the supplied floats, not real
 * values lost in earlier arithmetic, and uses no epsilon-based term removal.
 * @param terms - Original contributions, before any pairwise aggregation.
 * @param context - Domain operation description.
 * @returns Rounded batch sum with canonical zero.
 */
export function sumFinite(terms: Iterable<number>, context = 'sum'): number {
  const partials: number[] = []
  for (let x of terms) {
    operand(x, context)
    let count = 0
    for (let y of partials) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x]
      const hi = result(x + y, false, context)
      const lo = y - (hi - x)
      if (lo !== 0) partials[count++] = lo
      x = hi
    }
    partials.length = count
    if (x !== 0) partials.push(x)
  }
  let hi = partials.pop()
  if (hi === undefined) return 0
  let lo = 0
  for (let y = partials.pop(); y !== undefined; y = partials.pop()) {
    const x = hi
    hi = result(x + y, false, context)
    lo = y - (hi - x)
    if (lo !== 0) break
  }
  // Same-sign lower partials break a half-way tie away from zero.
  const tail = partials.at(-1) ?? 0
  if ((lo < 0 && tail < 0) || (lo > 0 && tail > 0)) {
    const y = lo * 2
    const x = hi + y
    if (y === x - hi) hi = result(x, false, context)
  }
  return result(hi, true, context)
}
