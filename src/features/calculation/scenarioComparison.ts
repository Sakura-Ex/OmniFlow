import type { LPRequest, LPResponse } from '@/common/types/lp'
import { documentKey } from '@/common/utils/saveBaseline'
import { compileNetwork, type CompiledNetwork, type NetworkCompileInput } from './networkCompiler'
import { constraintTrialQuantities, constraintTrialInstallation } from './constraintTrialChoices'
import type { CalculationNodeResult } from '@/common/types/api'

/** A result always retains the exact model used to interpret its vector. */
export interface ScenarioCalculation {
  model: CompiledNetwork
  response: LPResponse
}

/** Numerical values belong to their own objective definitions; ranking requires matching definitions. */
export interface ScenarioObjectiveComparison {
  id: string
  baseline: number | null
  candidate: number | null
  delta: number | null
  conclusion: 'improved' | 'worsened' | 'unchanged' | 'unproven' | 'incomparable'
}

/** Replace vector indices with captured semantic identities for cross-model comparison.
 * @param model - Model whose complete priority stack is being compared.
 * @returns Stable objective definitions independent of column ordering.
 */
function objectiveDefinitions(model: CompiledNetwork) {
  return [...model.request.objectives]
    .sort((a, b) => a.priority - b.priority)
    .map(objective => ({
      ...objective,
      coefficients: objective.coefficients
        .map(term => {
          const origin = model.provenance.variables[term.col]
          const variable = model.request.variables[term.col]
          if (origin === undefined || variable === undefined)
            throw new Error(`Missing objective variable at column ${term.col}`)
          return {
            id: variable.id,
            value: term.value,
            kind: origin.kind,
            ports: origin.portKeys
              .map(key => {
                const port = model.ports.find(item => item.key === key)
                return port
                  ? { key, resourceId: port.resourceId, semantics: port.semantics, unit: port.unit }
                  : { key }
              })
              .sort((a, b) => a.key.localeCompare(b.key)),
          }
        })
        .sort((a, b) => a.id.localeCompare(b.id)),
    }))
}

/** Compare final objective values without assuming vector columns or priority IDs have the same meaning.
 * @param baseline - Request-bound baseline calculation.
 * @param candidate - Request-bound candidate calculation.
 * @returns Per-layer values; changed objectives or unit definitions prevent a ranking.
 */
export function compareScenarioObjectives(
  baseline: ScenarioCalculation,
  candidate: ScenarioCalculation,
): ScenarioObjectiveComparison[] {
  const comparable =
    documentKey(baseline.model.environment) === documentKey(candidate.model.environment) &&
    documentKey(objectiveDefinitions(baseline.model)) ===
      documentKey(objectiveDefinitions(candidate.model))
  /**
   * Find and evaluate the named objective for a calculated scenario.
   * @param calculation - Compiled scenario and its verified response.
   * @param id - Stable objective ID to evaluate.
   * @returns Normalized objective value, or null if unavailable or nonfinite.
   */
  const value = (calculation: ScenarioCalculation, id: string) => {
    const objective = calculation.model.request.objectives.find(item => item.id === id)
    const solution = calculation.response.solution
    if (!objective || !solution) return null
    const result =
      objective.coefficients.reduce(
        (sum, term) => sum + term.value * (solution.values[term.col] ?? Number.NaN),
        0,
      ) / objective.normalization_scale
    return Number.isFinite(result) ? result : null
  }
  const ids = [
    ...new Set(
      [...baseline.model.request.objectives, ...candidate.model.request.objectives].map(
        item => item.id,
      ),
    ),
  ]
  return ids.map(id => {
    const before = value(baseline, id),
      after = value(candidate, id)
    const delta = comparable && before !== null && after !== null ? after - before : null
    const objective = baseline.model.request.objectives.find(item => item.id === id)
    const tolerance = objective
      ? 2 *
        (objective.abs_tolerance +
          objective.rel_tolerance * Math.max(Math.abs(before ?? 0), Math.abs(after ?? 0)))
      : 0
    const proven =
      baseline.response.status === 'success' &&
      candidate.response.status === 'success' &&
      delta !== null
    return {
      id,
      baseline: before,
      candidate: after,
      delta,
      conclusion: !comparable
        ? 'incomparable'
        : !proven
          ? 'unproven'
          : delta < -tolerance
            ? 'improved'
            : delta > tolerance
              ? 'worsened'
              : 'unchanged',
    }
  })
}

/** Isolated evidence from a bounded two-scenario calculation. */
export interface ScenarioComparisonRun {
  status: 'complete' | 'cancelled' | 'budget_exhausted'
  baseline?: ScenarioCalculation
  candidate?: ScenarioCalculation
  objectives: ScenarioObjectiveComparison[]
}

/** Capture and solve both inputs with separate identities and a shared deadline.
 * @param options - Immutable source inputs, transport, cancellation check and total budget.
 * @param options.baseline - Saved baseline inputs.
 * @param options.candidate - Saved candidate inputs.
 * @param options.requestPrefix - Unique namespace for this run.
 * @param options.budgetMs - Total compilation and transport budget, at most 60 seconds.
 * @param options.solve - Transport returning validated evidence with cancellation and timeout support.
 * @param options.isCurrent - Whether this comparison is still selected and authorized.
 * @param options.now - Injectable monotonic clock.
 * @returns Validated results without changing the canvas or persisted scenarios.
 */
export async function runScenarioComparison(options: {
  baseline: NetworkCompileInput
  candidate: NetworkCompileInput
  requestPrefix: string
  budgetMs: number
  solve: (request: LPRequest) => Promise<LPResponse>
  isCurrent: () => boolean
  now?: () => number
}): Promise<ScenarioComparisonRun> {
  if (!Number.isFinite(options.budgetMs) || options.budgetMs <= 0 || options.budgetMs > 60000)
    throw new Error('Comparison budget must be between 0 and 60000 ms')
  const now = options.now ?? (() => performance.now()),
    deadline = now() + options.budgetMs
  const inputs = structuredClone([options.baseline, options.candidate])
  const models = inputs.map((input, index) =>
    compileNetwork({
      ...input,
      requestId: `${options.requestPrefix}:${index}`,
      documentRevision: 0,
    }),
  )
  const result: ScenarioComparisonRun = { status: 'complete', objectives: [] }
  /**
   * Return an empty objective comparison on cancellation.
   * @returns Cancelled result with no comparable objectives.
   */
  const cancelled = (): ScenarioComparisonRun => ({ status: 'cancelled', objectives: [] })
  for (const model of models) {
    if (!options.isCurrent()) return cancelled()
    const remaining = Math.floor(deadline - now())
    if (remaining <= 0) return { ...result, status: 'budget_exhausted' }
    const request = {
      ...model.request,
      solver_options: { ...model.request.solver_options, time_limit_ms: remaining },
    }
    let response: LPResponse
    try {
      response = await options.solve(request)
    } catch (error) {
      if (!options.isCurrent()) return cancelled()
      if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
      throw error
    }
    if (!options.isCurrent()) return cancelled()
    if (now() > deadline) return { ...result, status: 'budget_exhausted' }
    const calculation = { model, response }
    if (result.baseline) {
      result.candidate = calculation
      result.objectives = compareScenarioObjectives(result.baseline, calculation)
    } else result.baseline = calculation
  }
  return result
}

/** A present variable with no feasible solution retains a null value. */
interface ScenarioQuantityValue {
  kind: CompiledNetwork['provenance']['variables'][number]['kind']
  nodeId?: string
  resourceId?: string
  unit?: string
  value: number | null
}

/** Absent sides identify added/removed variables rather than a measured zero. */
export interface ScenarioQuantityComparison {
  id: string
  baseline: ScenarioQuantityValue | null
  candidate: ScenarioQuantityValue | null
  comparable: boolean
  delta: number | null
}

/** Match semantic variable identities independently from vector and network ordering.
 * @param model - Captured model owning the variable.
 * @param origin - Provenance of the confirmed local column.
 * @returns Stable meaning and units of a variable, excluding changed bounds or coefficients.
 */
function variableMeaning(
  model: CompiledNetwork,
  origin: CompiledNetwork['provenance']['variables'][number],
): string {
  return documentKey({
    kind: origin.kind,
    nodeId: origin.nodeId,
    unit: origin.unit,
    ports: origin.portKeys
      .map(key => {
        const port = model.ports.find(item => item.key === key)
        return port
          ? { key, resourceId: port.resourceId, semantics: port.semantics, unit: port.unit }
          : { key }
      })
      .sort((a, b) => a.key.localeCompare(b.key)),
  })
}

/** Return only finite differences between known quantities.
 * @param before - Baseline value, or unknown.
 * @param after - Candidate value, or unknown.
 * @returns Candidate minus baseline, preserving unknowns and arithmetic overflow.
 */
function quantityDelta(
  before: number | null | undefined,
  after: number | null | undefined,
): number | null {
  if (before === null || before === undefined || after === null || after === undefined) return null
  const delta = after - before
  return Number.isFinite(delta) ? delta : null
}

/** Compare each variable using its own model's vector, labels and unit environment.
 * @param baseline - Validated baseline calculation.
 * @param candidate - Validated candidate calculation.
 * @returns Numeric differences only for matching meanings; never an optimality ranking.
 */
export function compareScenarioQuantities(
  baseline: ScenarioCalculation,
  candidate: ScenarioCalculation,
): ScenarioQuantityComparison[] {
  /**
   * Index human-readable quantities for the compiled scenario.
   * @param calculation - Compiled model and response for one scenario.
   * @returns Quantity descriptions keyed by their stable IDs.
   */
  const describe = (calculation: ScenarioCalculation) => {
    const labels = constraintTrialQuantities(calculation.model)
    return new Map(
      calculation.model.request.variables.map((variable, column) => {
        // The compiler creates one provenance record per variable; labels preserve that order.
        const label = labels[column]
        const origin = calculation.model.provenance.variables[column]
        if (!label || !origin) throw new Error(`Missing variable provenance at column ${column}`)
        return [
          variable.id,
          {
            meaning: variableMeaning(calculation.model, origin),
            quantity: { ...label, value: calculation.response.solution?.values[column] ?? null },
          },
        ]
      }),
    )
  }
  const before = describe(baseline),
    after = describe(candidate)
  const sameEnvironment =
    documentKey(baseline.model.environment) === documentKey(candidate.model.environment)
  return [...new Set([...before.keys(), ...after.keys()])].map(id => {
    const left = before.get(id),
      right = after.get(id)
    const comparable = sameEnvironment && !!left && !!right && left.meaning === right.meaning
    return {
      id,
      baseline: left?.quantity ?? null,
      candidate: right?.quantity ?? null,
      comparable,
      delta: comparable ? quantityDelta(left.quantity.value, right.quantity.value) : null,
    }
  })
}

/** Independently projected machine installation, including missing-solution and absent-node states. */
export interface ScenarioInstallationComparison {
  nodeId: string
  baselinePresent: boolean
  candidatePresent: boolean
  baseline: CalculationNodeResult | null
  candidate: CalculationNodeResult | null
  comparable: boolean
  delta: {
    planned_installed: number | null
    existing_installed: number | null
    additional_installed: number | null
    utilization: number | null
  } | null
}

/** Compare machine installation evidence without inventing inventory or integer optimality.
 * @param baseline - Validated baseline model and result.
 * @param candidate - Validated candidate model and result.
 * @returns Independently projected values with unknowns retained and no automatic ranking.
 */
export function compareScenarioInstallations(
  baseline: ScenarioCalculation,
  candidate: ScenarioCalculation,
): ScenarioInstallationComparison[] {
  const before = new Map(
    constraintTrialInstallation(baseline.model, baseline.response).map(row => [
      row.nodeId,
      row.quantities,
    ]),
  )
  const after = new Map(
    constraintTrialInstallation(candidate.model, candidate.response).map(row => [
      row.nodeId,
      row.quantities,
    ]),
  )
  const quantities = compareScenarioQuantities(baseline, candidate)
  return [...new Set([...before.keys(), ...after.keys()])].map(nodeId => {
    const left = before.get(nodeId) ?? null,
      right = after.get(nodeId) ?? null
    const comparable = quantities.some(
      row => row.baseline?.kind === 'operation' && row.baseline.nodeId === nodeId && row.comparable,
    )
    return {
      nodeId,
      baselinePresent: before.has(nodeId),
      candidatePresent: after.has(nodeId),
      baseline: left,
      candidate: right,
      comparable,
      delta:
        comparable && left && right
          ? {
              planned_installed: quantityDelta(left.planned_installed, right.planned_installed),
              existing_installed: quantityDelta(left.existing_installed, right.existing_installed),
              additional_installed: quantityDelta(
                left.additional_installed,
                right.additional_installed,
              ),
              utilization: quantityDelta(left.utilization, right.utilization),
            }
          : null,
    }
  })
}
