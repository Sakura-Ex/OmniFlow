import {
  describeConstraintBound,
  replaceConstraintBound,
  type ConstraintParameter,
} from './constraintBounds'
import { compileNetwork, type CompiledNetwork, type NetworkCompileInput } from './networkCompiler'
import type { LPRequest, LPResponse } from '@/common/types/lp'

/** Prioritize a configured cost layer without changing its weights, ratios or constraints.
 * @param baseline - Captured original document.
 * @param objectiveId - Existing pure minimization layer containing supply or disposal cost.
 * @returns Independent analysis baseline with the selected cost layer first.
 */
export function prepareCostAnalysis(
  baseline: NetworkCompileInput,
  objectiveId: string,
): NetworkCompileInput {
  const original = compileNetwork(baseline)
  const selected = original.request.objectives.find(item => item.id === objectiveId)
  if (
    !selected ||
    !selected.coefficients.length ||
    selected.coefficients.some(term => term.value <= 0) ||
    !selected.coefficients.some(term => {
      const kind = original.provenance.variables[term.col]?.kind
      return kind === 'source' || kind === 'spill'
    })
  )
    throw new Error('Choose a configured supply or disposal cost layer')
  const order = [
    selected.priority,
    ...original.request.objectives
      .filter(item => item.id !== objectiveId)
      .map(item => item.priority),
  ]
  const input = structuredClone(baseline)
  input.configuration = structuredClone(original.configuration)
  /**
   * Map an objective priority to its place in the selected ordering.
   * @param objective - Objective to update in place if its priority occurs in the new order.
   */
  const move = (objective: { priority: number } | undefined) => {
    if (objective && order.includes(objective.priority))
      objective.priority = order.indexOf(objective.priority)
  }
  for (const policy of Object.values(input.configuration.ports)) {
    const boundary = policy.boundary
    if (boundary?.kind === 'delivery' && boundary.mode === 'maximize') move(boundary.objective)
    else if (boundary?.kind === 'source' || boundary?.kind === 'spill') move(boundary.cost)
  }
  move(input.configuration.minimizeMachines)
  compileNetwork(input)
  return input
}

/** Prepare a maximum-delivery analysis while keeping the original document untouched.
 * @param baseline - Original domain snapshot.
 * @param address - Explicit delivery port whose demand is replaced for this analysis.
 * @returns Detached baseline with a leading delivery objective and all other priorities retained in order.
 */
export function prepareCapacityAnalysis(
  baseline: NetworkCompileInput,
  address: string,
): NetworkCompileInput {
  const original = compileNetwork(baseline)
  const port = original.ports.find(item => item.key === address)
  const input = structuredClone(baseline)
  input.configuration = structuredClone(original.configuration)
  const policy = input.configuration.ports[address]
  if (
    !port ||
    port.semantics !== 'flow' ||
    !policy ||
    policy.boundary?.kind !== 'delivery' ||
    policy.boundary.mode === 'maximize'
  )
    throw new Error('Choose a non-maximized flow delivery for capacity analysis')
  const priorities = [...new Set(original.request.objectives.map(item => item.priority))].sort(
    (a, b) => a - b,
  )
  /**
   * Reserve the leading priority and renumber an existing objective.
   * @param objective - Existing objective whose trial priority is shifted after the leading objective.
   */
  const shift = (objective: { priority: number } | undefined) => {
    if (objective) objective.priority = priorities.indexOf(objective.priority) + 1
  }
  for (const policy of Object.values(input.configuration.ports)) {
    const item = policy.boundary
    if (item?.kind === 'delivery' && item.mode === 'maximize') shift(item.objective)
    else if (item?.kind === 'source' || item?.kind === 'spill') shift(item.cost)
  }
  shift(input.configuration.minimizeMachines)
  // Retain explicit capacity; only this delivery's demand is released for exploration.
  policy.boundary = {
    kind: 'delivery',
    mode: 'maximize',
    amount: 0,
    capacity: policy.boundary.capacity,
    objective: { priority: 0, weight: 1, scale: 1 },
  }
  compileNetwork(input)
  return input
}

/** One explicit increase in a finite, canonical constraint value. */
export type ConstraintChange = ConstraintParameter & { upper: number }

/** An isolated experiment preserving every original objective and graph identity. */
export interface ConstraintTrial {
  input: NetworkCompileInput
  model: CompiledNetwork
  change: ConstraintChange
  before: number
  after: number
  resourceId?: string
  unit: string
}

/** One candidate may change several distinct bounds together. */
export interface ConstraintTrialGroup {
  input: NetworkCompileInput
  model: CompiledNetwork
  changes: Array<Omit<ConstraintTrial, 'input' | 'model'>>
}

/** Compile a joint candidate, rejecting repeated constraints including shared-pool aliases.
 * @param baseline - Original analysis snapshot.
 * @param changes - One to 32 explicit increases applied together.
 * @param requestId - Identity of the joint candidate.
 * @returns Fully compiled candidate and all reviewed changes in order.
 */
export function prepareConstraintTrialGroup(
  baseline: NetworkCompileInput,
  changes: ConstraintChange[],
  requestId: string,
): ConstraintTrialGroup {
  if (!changes.length || changes.length > 32)
    throw new Error('Choose between 1 and 32 constraint changes')
  const original = compileNetwork(baseline)
  const identities = new Set<string>()
  for (const change of changes) {
    const identity = JSON.stringify([
      change.kind,
      'nodeId' in change
        ? change.nodeId
        : change.kind === 'capacity'
          ? original.ports.find(port => port.key === change.portKey)?.netId
          : change.portKey,
    ])
    if (identities.has(identity)) throw new Error('Choose each constraint only once')
    identities.add(identity)
  }
  let input = baseline,
    model = original
  const descriptions: ConstraintTrialGroup['changes'] = []
  for (const change of changes) {
    const trial = prepareConstraintTrial(input, change, requestId)
    input = trial.input
    model = trial.model
    descriptions.push({
      change: trial.change,
      before: trial.before,
      after: trial.after,
      resourceId: trial.resourceId,
      unit: trial.unit,
    })
  }
  return { input, model, changes: descriptions }
}

/** Apply a single declared increase to a cloned input, then compile its complete model.
 * @param baseline - Captured domain inputs, never mutated.
 * @param change - A finite bound to increase in canonical units.
 * @param requestId - Distinct request identity for this trial.
 * @returns Independent candidate and a located, unit-bearing change description.
 */
export function prepareConstraintTrial(
  baseline: NetworkCompileInput,
  change: ConstraintChange,
  requestId: string,
): ConstraintTrial {
  if (!Number.isFinite(change.upper) || change.upper < 0)
    throw new Error('Trial upper bound must be finite and nonnegative')
  const original = compileNetwork(baseline)
  const description = describeConstraintBound(baseline, original, change)
  if (change.upper <= description.before)
    throw new Error('Trial must increase an existing finite constraint')
  const input = replaceConstraintBound(baseline, original, change, change.upper, requestId)
  const model = compileNetwork(input)
  return { input, model, change: structuredClone(change), ...description, after: change.upper }
}

/** Final-vector objective values, including tradeoffs at every priority. */
export interface TrialObjectiveComparison {
  id: string
  priority: number
  baseline: number | null
  candidate: number | null
  delta: number | null
  conclusion: 'improved' | 'worsened' | 'unchanged' | 'unproven'
}

/** Compare final solutions under identical minimization objectives, respecting solver tolerances.
 * @param request - The preserved baseline objective definitions.
 * @param baseline - Validated baseline response.
 * @param candidate - Validated candidate response.
 * @returns All objective changes; incomplete optimization never produces a proven ranking.
 */
export function compareTrialObjectives(
  request: LPRequest,
  baseline: LPResponse,
  candidate: LPResponse,
): TrialObjectiveComparison[] {
  return request.objectives.map(objective => {
    /**
     * Evaluate the objective from solution columns.
     * @param response - Response carrying the candidate solution vector.
     * @returns The normalized objective value, or null if unavailable or nonfinite.
     */
    const value = (response: LPResponse) => {
      const solution = response.solution
      if (!solution) return null
      const sum =
        objective.coefficients.reduce(
          (total, entry) => total + entry.value * (solution.values[entry.col] ?? Number.NaN),
          0,
        ) / objective.normalization_scale
      return Number.isFinite(sum) ? sum : null
    }
    const before = value(baseline),
      after = value(candidate)
    const delta = before !== null && after !== null ? after - before : null
    const tolerance =
      2 *
      (objective.abs_tolerance +
        objective.rel_tolerance * Math.max(Math.abs(before ?? 0), Math.abs(after ?? 0)))
    const proven = baseline.status === 'success' && candidate.status === 'success' && delta !== null
    return {
      id: objective.id,
      priority: objective.priority,
      baseline: before,
      candidate: after,
      delta,
      conclusion: !proven
        ? 'unproven'
        : delta < -tolerance
          ? 'improved'
          : delta > tolerance
            ? 'worsened'
            : 'unchanged',
    }
  })
}

/** Evidence from one sequential experiment; no canvas or result store is written. */
export interface ConstraintTrialRun {
  status: 'complete' | 'cancelled' | 'budget_exhausted'
  objectiveId: string
  plannedTrials: number
  baseline?: LPResponse
  trials: Array<{
    trial: ConstraintTrialGroup
    response: LPResponse
    objectives: TrialObjectiveComparison[]
  }>
}

/** Enumerate bounded candidate sets, checking small combinations before larger ones.
 * @param changes - Explicit finite increases selected by the user.
 * @param mode - Independent changes, one joint candidate, or all nonempty subsets.
 * @returns Detached candidate change groups, with no implicit unselected constraints.
 */
export function constraintTrialGroups(
  changes: ConstraintChange[],
  mode: 'independent' | 'joint' | 'combinations',
): ConstraintChange[][] {
  if (!changes.length || changes.length > 32)
    throw new Error('Choose between 1 and 32 constraint changes')
  const captured = structuredClone(changes)
  if (mode === 'joint') return [captured]
  if (mode === 'independent') return captured.map(change => [change])
  if (captured.length > 5)
    throw new Error('Combination search supports at most 5 selected constraints')
  const groups: ConstraintChange[][] = []
  for (let mask = 1; mask < 2 ** captured.length; mask++)
    groups.push(captured.filter((_, index) => (mask & (1 << index)) !== 0))
  return groups.sort((a, b) => a.length - b.length)
}

/** Solve a captured baseline followed by independent single-constraint increases.
 * @param options - Domain snapshot, explicit existing objective, bounded work and transport.
 * @param options.input - Full domain input to capture before any asynchronous work.
 * @param options.objectiveId - Explicit objective already present in the model.
 * @param options.changes - Independent increases, each relative to the same baseline.
 * @param options.mode - Independent changes by default, one joint candidate, or bounded combination search.
 * @param options.requestPrefix - Unique identity namespace for the run.
 * @param options.budgetMs - Total deadline for compilation and all requests.
 * @param options.solve - Transport returning validated, request-bound solver evidence.
 * @param options.isCurrent - Whether the run remains authorized and its input remains current.
 * @param options.now - Monotonic clock, injectable for deadline tests.
 * @returns Validated evidence; cancellation discards all results and stops further dispatch.
 */
export async function runConstraintTrials(options: {
  input: NetworkCompileInput
  objectiveId: string
  changes: ConstraintChange[]
  mode?: 'independent' | 'joint' | 'combinations'
  requestPrefix: string
  budgetMs: number
  solve: (request: LPRequest) => Promise<LPResponse>
  isCurrent: () => boolean
  now?: () => number
}): Promise<ConstraintTrialRun> {
  if (!Number.isFinite(options.budgetMs) || options.budgetMs <= 0 || options.budgetMs > 60000)
    throw new Error('Trial budget must be between 0 and 60000 ms')
  const now = options.now ?? (() => performance.now())
  const deadline = now() + options.budgetMs
  const groups = constraintTrialGroups(options.changes, options.mode ?? 'independent')
  const input = structuredClone(options.input)
  input.requestId = `${options.requestPrefix}:baseline`
  const model = compileNetwork(input)
  if (!model.request.objectives.some(objective => objective.id === options.objectiveId))
    throw new Error('Choose an existing analysis objective')
  // Validate all selected changes before dispatch; compile subsets only while budget remains.
  for (const changes of options.mode === 'joint' || options.mode === 'combinations'
    ? [structuredClone(options.changes)]
    : groups) {
    prepareConstraintTrialGroup(input, changes, `${options.requestPrefix}:validation`)
  }
  const result: ConstraintTrialRun = {
    status: 'complete',
    objectiveId: options.objectiveId,
    plannedTrials: groups.length,
    trials: [],
  }
  /**
   * Construct a cancelled trial result tied to the requested objective.
   * @returns Cancelled trial with the selected objective ID.
   */
  const cancelled = (): ConstraintTrialRun => ({
    status: 'cancelled',
    objectiveId: options.objectiveId,
    plannedTrials: groups.length,
    trials: [],
  })
  for (const [index, changes] of [null, ...groups].entries()) {
    if (!options.isCurrent()) return cancelled()
    if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
    const plan =
      changes === null
        ? null
        : prepareConstraintTrialGroup(input, changes, `${options.requestPrefix}:${index - 1}`)
    const request = plan?.model.request ?? model.request
    const remaining = Math.floor(deadline - now())
    if (remaining <= 0) return { ...result, status: 'budget_exhausted' }
    const bounded = {
      ...request,
      solver_options: { ...request.solver_options, time_limit_ms: remaining },
    }
    let response: LPResponse
    try {
      response = await options.solve(bounded)
    } catch (error) {
      if (!options.isCurrent()) return cancelled()
      if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
      throw error
    }
    if (!options.isCurrent()) return cancelled()
    if (now() > deadline) return { ...result, status: 'budget_exhausted' }
    if (!plan) result.baseline = response
    else {
      if (!result.baseline) throw new Error('Constraint trial has no baseline response')
      result.trials.push({
        trial: plan,
        response,
        objectives: compareTrialObjectives(model.request, result.baseline, response),
      })
    }
  }
  return result
}
