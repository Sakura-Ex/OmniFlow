import { divideFinite, multiplyFinite, sumFinite } from '@/common/numeric/finiteArithmetic'
import type { LPRequest, LPResponse } from '@/common/types/lp'

/** Wire evidence reconstructed against a submitted model. */
type Evidence = NonNullable<LPResponse['solution']>['feasibility']
/** One reported row, distinct from the authoritative row below. */
type Row = Evidence['row_residuals'][number]
/** Canonical or submitted sparse coefficients, as specified by the caller. */
type Coefficients = Array<{ col: number; value: number }>
/** Original request row or independently reconstructed normalized lock. */
type CheckRow = { id: string; kind: Row['kind']; coefficients: Coefficients; rhs: number }
const ABSOLUTE = 1e-7
const RELATIVE = 1e-9

/** Keep rounded subtraction/addition finite without changing its operation order.
 * @param value - Rounded arithmetic result.
 * @returns Finite result.
 */
function finite(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Nonfinite calculation evidence')
  return value
}

/** Batch duplicate reduction precedes multiplication and normalization.
 * @param entries - Additive submitted coefficients.
 * @returns Nonzero coefficients in ascending column order.
 */
function canonical(entries: Coefficients): Coefficients {
  const groups = new Map<number, number[]>()
  for (const entry of entries) {
    const group = groups.get(entry.col) ?? []
    group.push(entry.value)
    groups.set(entry.col, group)
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([col, terms]) => ({ col, value: sumFinite(terms) }))
    .filter(entry => entry.value !== 0)
}

/** Evaluate the specified canonical binary64 expression, failing closed on range loss.
 * @param coefficients - Canonical column-sorted coefficients.
 * @param values - Candidate vector in request order.
 * @returns Accurately rounded sum of checked products.
 */
function dot(coefficients: Coefficients, values: number[]): number {
  // Request validation bounds every column; verifyVector preserves that dimension.
  return sumFinite(coefficients.map(entry => multiplyFinite(entry.value, values[entry.col]!)))
}

/** Derive the fixed v2 original-unit threshold.
 * @param value - Evaluated row or variable value.
 * @param rhs - Row RHS or one explicit bound.
 * @returns Checked acceptance threshold.
 */
function tolerance(value: number, rhs: number): number {
  return finite(ABSOLUTE + multiplyFinite(RELATIVE, Math.max(Math.abs(value), Math.abs(rhs))))
}

/** Evidence equality is exact rounded numeric equality, never feasibility slack.
 * @param actual - Reported evidence field.
 * @param expected - Independently reconstructed field.
 * @param context - Located failure description.
 */
function equal(actual: unknown, expected: unknown, context: string): void {
  if (actual !== expected) throw new Error(context)
}

/** Build row indexes once per submitted request, preserving separate lock identities.
 * @param request - Submitted mathematical model.
 * @returns Canonical original rows in request order.
 */
function originalRows(request: LPRequest): CheckRow[] {
  return (['equalities', 'inequalities'] as const).flatMap(key => {
    const source = request[key]
    const entries: Coefficients[] = source.row_ids.map(() => [])
    // LPRequestSchema owns sparse indexes and row/RHS alignment.
    source.entries.forEach(entry => entries[entry.row]!.push(entry))
    return source.row_ids.map((id, i) => {
      const rhs = source.rhs[i]!
      const coefficients = entries[i]!
      return {
        id,
        rhs,
        kind: key === 'equalities' ? ('equality' as const) : ('inequality' as const),
        coefficients: canonical(coefficients),
      }
    })
  })
}

/** Replay all original constraints and active locks using the evidence's own vector.
 * @param request - Submitted model and explicit bounds.
 * @param evidence - Reported stage or final feasibility.
 * @param rows - Canonical original rows.
 * @param locks - Locks from preceding completed stages.
 * @returns Verified vector in request order.
 */
function verifyVector(
  request: LPRequest,
  evidence: Evidence,
  rows: CheckRow[],
  locks: CheckRow[],
): number[] {
  equal(
    evidence.absolute_tolerance,
    ABSOLUTE,
    'Calculation evidence absolute tolerance does not match v2',
  )
  equal(
    evidence.relative_tolerance,
    RELATIVE,
    'Calculation evidence relative tolerance does not match v2',
  )
  equal(
    evidence.bound_slacks.length,
    request.variables.length,
    'Calculation response variable identities do not match',
  )
  let maxViolation = 0
  const values = request.variables.map((variable, i) => {
    // Shape parsing gives a dense array; its length was matched above.
    const bound = evidence.bound_slacks[i]!
    const context = `Solution violates bound or evidence: ${variable.id}`
    equal(bound.variable_id, variable.id, 'Calculation response variable identities do not match')
    const value = bound.value
    const lower = variable.lower === null ? null : finite(value - variable.lower)
    const upper = variable.upper === null ? null : finite(variable.upper - value)
    const tolerances = [variable.lower, variable.upper]
      .filter((b): b is number => b !== null)
      .map(b => tolerance(value, b))
    const threshold = tolerances.length ? Math.min(...tolerances) : tolerance(value, 0)
    const violation = Math.max(0, -(lower ?? 0), -(upper ?? 0))
    equal(bound.lower_slack, lower, context)
    equal(bound.upper_slack, upper, context)
    equal(bound.tolerance, threshold, context)
    equal(bound.violation, violation, context)
    equal(bound.passed, violation <= threshold, context)
    if (violation > threshold) throw new Error(context)
    maxViolation = Math.max(maxViolation, violation)
    return value
  })
  const rowIndex = new Map<string, Row>()
  const lockIndex = new Map<string, Row>()
  for (const row of evidence.row_residuals) {
    const index = row.kind === 'objective_lock' ? lockIndex : rowIndex
    if (index.has(row.row_id))
      throw new Error(
        `Unknown or duplicate ${row.kind === 'objective_lock' ? 'objective lock row' : 'row'}: ${row.row_id}`,
      )
    index.set(row.row_id, row)
  }
  equal(rowIndex.size, rows.length, 'Solution violates or omits row evidence')
  equal(lockIndex.size, locks.length, 'Unknown or missing objective lock row')
  for (const row of [...rows, ...locks]) {
    const reported = (row.kind === 'objective_lock' ? lockIndex : rowIndex).get(row.id)
    const context =
      row.kind === 'objective_lock'
        ? `Invalid objective lock row: ${row.id}`
        : `Solution violates or omits row: ${row.id}`
    if (!reported) throw new Error(context)
    const activity = dot(row.coefficients, values)
    const residual = finite(activity - row.rhs)
    const threshold = tolerance(activity, row.rhs)
    const violation = row.kind === 'equality' ? Math.abs(residual) : Math.max(0, residual)
    for (const [key, value] of Object.entries({
      kind: row.kind,
      activity,
      rhs: row.rhs,
      residual,
      slack: row.kind === 'equality' ? null : -residual,
      tolerance: threshold,
      violation,
      passed: violation <= threshold,
    })) {
      equal(reported[key as keyof Row], value, context)
    }
    if (violation > threshold) throw new Error(context)
    maxViolation = Math.max(maxViolation, violation)
  }
  equal(evidence.passed, true, 'Calculation evidence failed')
  equal(
    evidence.max_violation,
    maxViolation,
    'Calculation evidence maximum violation does not match',
  )
  return values
}

/** Bind every status's stage prefix, historical vectors and final locks to the request.
 * @param request - Shape-validated submitted model with checked sparse indexes and dimensions.
 * @param response - Shape-validated response, with untrusted numerical claims.
 */
export function verifyCalculationEvidence(request: LPRequest, response: LPResponse): void {
  const rows =
    response.solution || response.objective_results.some(stage => stage.feasibility)
      ? originalRows(request)
      : []
  const objectives = [...request.objectives].sort((a, b) => a.priority - b.priority)
  const expected = objectives.length ? objectives : [null]
  const stages = response.objective_results
  if (
    stages.length > expected.length ||
    (response.status === 'success' && stages.length !== expected.length)
  )
    throw new Error('Calculation response objective identities do not match')
  if (response.status === 'invalid_model' && stages.length)
    throw new Error('Invalid model response cannot contain optimization stages')
  if (
    (response.status === 'infeasible' || response.status === 'unbounded') &&
    stages.at(-1)?.status !== response.status
  )
    throw new Error('Calculation response stage status does not match')
  const locks: CheckRow[] = []
  stages.forEach((stage, i) => {
    const spec = expected[i]
    const normalizationScale = spec?.normalization_scale ?? 1
    const context = 'Calculation response objective identities or parameters do not match'
    equal(stage.objective_id, spec?.id ?? null, context)
    equal(stage.priority, spec?.priority ?? null, context)
    equal(stage.normalization_scale, normalizationScale, context)
    equal(stage.abs_tolerance, spec?.abs_tolerance ?? 0, context)
    equal(stage.rel_tolerance, spec?.rel_tolerance ?? 0, context)
    if (i < stages.length - 1 && stage.status !== 'optimal')
      throw new Error('Calculation response has an invalid stage prefix')
    if (stage.status !== 'optimal' && stage.status !== response.status)
      throw new Error('Calculation response stage status does not match')
    if (!stage.feasibility) {
      if (
        stage.status === 'optimal' ||
        stage.value !== null ||
        stage.normalized_value !== null ||
        stage.lock_upper !== null
      )
        throw new Error('Calculation stage omits vector evidence')
      return
    }
    const values = verifyVector(request, stage.feasibility, rows, locks)
    const raw = canonical(spec?.coefficients ?? [])
    const normalized = raw.map(entry => ({
      col: entry.col,
      value: divideFinite(entry.value, normalizationScale),
    }))
    const value = dot(raw, values)
    const normalizedValue = dot(normalized, values)
    equal(stage.value, value, 'Calculation objective value does not match')
    equal(
      stage.normalized_value,
      normalizedValue,
      'Calculation normalized objective value does not match',
    )
    const upper =
      stage.status === 'optimal'
        ? finite(
            normalizedValue +
              finite(
                (spec?.abs_tolerance ?? 0) +
                  multiplyFinite(spec?.rel_tolerance ?? 0, Math.abs(normalizedValue)),
              ),
          )
        : null
    equal(stage.lock_upper, upper, 'Calculation objective lock does not match')
    if (spec && upper !== null)
      locks.push({ id: spec.id, kind: 'objective_lock', coefficients: normalized, rhs: upper })
  })
  if (response.solution) {
    const values = verifyVector(request, response.solution.feasibility, rows, locks)
    response.solution.variable_ids.forEach((id, i) =>
      equal(id, request.variables[i]?.id, 'Calculation response variable identities do not match'),
    )
    response.solution.values.forEach((value, i) =>
      equal(value, values[i], 'Calculation response vector does not match'),
    )
  }
}
