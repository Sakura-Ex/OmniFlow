import { fixtureValue } from '../../../fixtures/assertions'
import { splitterNode } from '../../../fixtures/graphNodes'
import { expect, it, vi } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import {
  compareTrialObjectives,
  constraintTrialGroups,
  prepareCapacityAnalysis,
  prepareCostAnalysis,
  prepareConstraintTrial,
  prepareConstraintTrialGroup,
  runConstraintTrials,
} from './constraintTrial'
import { costAnalysisTargets } from './constraintTrialChoices'
import { compileNetwork } from './networkCompiler'
import { portKey } from '@/common/utils/portAddress'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import responses from '../../../fixtures/diagnostics/responses.json'

const source = { kind: 'boundary' as const, portKey: portKey('s', 's'), upper: 15 }
/** Resolve a solver response while preserving request identity and rejection semantics. */
type Solve = (request: LPRequest) => Promise<LPResponse>

// Parse inside the executor so fixture errors reject rather than escape synchronously.
/**
 * Return an infeasible response correlated with the submitted trial.
 * @param request - Submitted trial request providing the correlation identity.
 * @returns A promise resolving to validated infeasible evidence.
 */
const infeasible: Solve = request =>
  new Promise(resolve =>
    resolve(
      LPResponseSchema.parse({
        ...fixtureValue(responses[0]).original,
        request_id: request.request_id,
        document_revision: request.document_revision,
        compiler_fingerprint: request.compiler_fingerprint,
        model_stats: null,
      }),
    ),
  )

it('enumerates every selected combination once, with small sets first and a bounded search', () => {
  const changes = Array.from({ length: 5 }, (_, index) => ({
    kind: 'operation' as const,
    nodeId: String(index),
    upper: index + 1,
  }))
  const groups = constraintTrialGroups(changes, 'combinations')
  expect(groups).toHaveLength(31)
  expect(new Set(groups.map(group => JSON.stringify(group)))).toHaveProperty('size', 31)
  expect(groups.map(group => group.length)).toEqual([
    ...Array.from({ length: 5 }, () => 1),
    ...Array.from({ length: 10 }, () => 2),
    ...Array.from({ length: 10 }, () => 3),
    ...Array.from({ length: 5 }, () => 4),
    5,
  ])
  fixtureValue(changes[0]).upper = 99
  expect(fixtureValue(fixtureValue(groups[0])[0]).upper).toBe(1)
  expect(() => constraintTrialGroups([...changes, source], 'combinations')).toThrow('at most 5')
})

it('solves subsets against one baseline and retains captured change values across async work', async () => {
  const input = compilerFixture()
  fixtureValue(input.configuration).machines.r = { installed: null, operatingUpper: 10 }
  const changes = [{ ...source }, { kind: 'operation' as const, nodeId: 'r', upper: 15 }]
  /**
   * Mutate the caller's first change during the run to exercise captured inputs.
   * @param request - Trial request to correlate with the response.
   * @returns A promise resolving to infeasible evidence for that request.
   */
  const solve = vi.fn<Solve>(request => {
    fixtureValue(changes[0]).upper = 99
    return infeasible(request)
  })
  const result = await runConstraintTrials({
    input,
    changes,
    mode: 'combinations',
    objectiveId: 'priority:0',
    requestPrefix: 'search',
    budgetMs: 1000,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    solve,
  })
  expect(result.plannedTrials).toBe(3)
  expect(result.trials.map(item => item.trial.changes.length)).toEqual([1, 1, 2])
  expect(
    result.trials
      .flatMap(item => item.trial.changes)
      .every(item => item.before === 10 && item.after === 15),
  ).toBe(true)
  expect(solve).toHaveBeenCalledTimes(4)
  let clock = 0
  const partial = await runConstraintTrials({
    input,
    changes,
    mode: 'combinations',
    objectiveId: 'priority:0',
    requestPrefix: 'partial',
    budgetMs: 100,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    /**
     * Read the simulated clock used by the deadline check.
     * @returns Current simulated elapsed milliseconds.
     */
    now: () => clock,
    /**
     * Advance the clock at the second request and return infeasible evidence.
     * @param request - Trial request whose sequence suffix controls clock advancement.
     * @returns A promise resolving to infeasible evidence for that request.
     */
    solve: request => {
      if (request.request_id.endsWith(':1')) clock = 101
      return infeasible(request)
    },
  })
  expect(partial).toMatchObject({ status: 'budget_exhausted', plannedTrials: 3 })
  expect(partial.trials).toHaveLength(1)
})

it('promotes a whole configured cost layer without changing weights, ratios, bounds or other objective order', () => {
  const input = splitterFixture()
  fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
    kind: 'source',
    capacity: 10,
    cost: { priority: 5, weight: 2, scale: 3, ratioGroup: 'supply', ratio: 2 },
  }
  fixtureValue(input.configuration).ports[portKey('s2', 's')] = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'flow' },
    boundary: {
      kind: 'source',
      capacity: 5,
      cost: { priority: 5, weight: 4, scale: 2, ratioGroup: 'supply', ratio: 1 },
    },
  }
  input.nodes.push({
    ...structuredClone(fixtureValue(input.nodes.find(node => node.id === 's'))),
    id: 's2',
  })
  input.edges.push({
    ...fixtureValue(structuredClone(input.edges[0])),
    id: 'second-source',
    source: 's2',
  })
  fixtureValue(input.configuration).minimizeMachines = { priority: 99, weight: 1, scale: 1 }
  const before = structuredClone(input),
    model = compileNetwork(input)
  expect(costAnalysisTargets(model).map(item => item.id)).toEqual(['priority:5'])
  const analysis = prepareCostAnalysis(input, 'priority:5'),
    analyzed = compileNetwork(analysis)
  expect(input).toEqual(before)
  expect(fixtureValue(analyzed.request.objectives[0]).coefficients).toEqual(
    fixtureValue(model.request.objectives[1]).coefficients,
  )
  expect(fixtureValue(analyzed.request.objectives[1]).coefficients).toEqual(
    fixtureValue(model.request.objectives[0]).coefficients,
  )
  expect(analyzed.request.equalities).toEqual(model.request.equalities)
  expect(analyzed.request.variables).toEqual(model.request.variables)
  expect(
    fixtureValue(fixtureValue(analysis.configuration).ports[portKey('s', 's')]).boundary,
  ).toMatchObject({
    cost: { priority: 0, weight: 2, scale: 3, ratioGroup: 'supply', ratio: 2 },
  })
  expect(() => prepareCostAnalysis(input, 'priority:0')).toThrow('cost layer')
  fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
    kind: 'source',
    capacity: 10,
    cost: { priority: 0, weight: 2, scale: 3 },
  }
  fixtureValue(fixtureValue(input.configuration).ports[portKey('s2', 's')]).boundary = {
    kind: 'source',
    capacity: 5,
    cost: { priority: 0, weight: 4, scale: 2 },
  }
  expect(costAnalysisTargets(compileNetwork(input))).toEqual([])
  expect(() => prepareCostAnalysis(input, 'priority:0')).toThrow('cost layer')
})

it('promotes a spill-only cost layer and retains its compiled coefficients', () => {
  const input = splitterFixture()
  fixtureValue(fixtureValue(input.configuration).ports[portKey('u', 'u')]).boundary = {
    kind: 'spill',
    capacity: 3,
    cost: { priority: 5, weight: 4, scale: 2 },
  }
  const model = compileNetwork(input)
  const layer = fixtureValue(model.request.objectives.find(item => item.id === 'priority:5'))
  expect(model.request.objectives[0]?.id).not.toBe(layer.id)
  expect(
    layer.coefficients.map(term => fixtureValue(model.provenance.variables[term.col]).kind),
  ).toEqual(['spill'])
  expect(costAnalysisTargets(model).map(item => item.id)).toEqual([layer.id])
  const promoted = compileNetwork(prepareCostAnalysis(input, layer.id))
  expect(promoted.request.objectives[0]).toMatchObject({
    priority: 0,
    coefficients: layer.coefficients,
  })
})

it('explores a fixed delivery with identical analysis goals for baseline and candidate, preserving original inputs', () => {
  const input = compilerFixture()
  const target = portKey('t', 't')
  fixtureValue(fixtureValue(input.configuration).ports[target]).boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 5,
    capacity: 25,
  }
  input.nodes.push({
    ...structuredClone(fixtureValue(input.nodes.find(node => node.id === 't'))),
    id: 'other-target',
  })
  input.edges.push({
    ...structuredClone(fixtureValue(input.edges.find(edge => edge.target === 't'))),
    id: 'other-delivery',
    target: 'other-target',
  })
  const other = portKey('other-target', 't')
  fixtureValue(input.configuration).ports[other] = {
    ...structuredClone(fixtureValue(fixtureValue(input.configuration).ports[target])),
    boundary: { kind: 'delivery', mode: 'exact', amount: 2, capacity: null },
  }
  fixtureValue(fixtureValue(input.configuration).ports[source.portKey]).boundary = {
    kind: 'source',
    capacity: 10,
    cost: { priority: 4, weight: 2, scale: 3 },
  }
  fixtureValue(input.configuration).minimizeMachines = { priority: 9, weight: 1, scale: 1 }
  const before = structuredClone(input)
  const analysis = prepareCapacityAnalysis(input, target)
  const baseline = compileNetwork(analysis)
  const candidate = prepareConstraintTrial(analysis, source, 'capacity')
  expect(input).toEqual(before)
  expect(fixtureValue(fixtureValue(analysis.configuration).ports[target]).boundary).toEqual({
    kind: 'delivery',
    mode: 'maximize',
    amount: 0,
    capacity: 25,
    objective: { priority: 0, weight: 1, scale: 1 },
  })
  expect(baseline.request.objectives.map(item => item.priority)).toEqual([0, 1, 2])
  expect(
    fixtureValue(fixtureValue(baseline.request.objectives[1]).coefficients[0]).value,
  ).toBeCloseTo(2 / 3)
  expect(candidate.model.request.objectives).toEqual(baseline.request.objectives)
  expect(fixtureValue(analysis.configuration).ports[other]).toEqual(
    fixtureValue(input.configuration).ports[other],
  )
  expect(
    baseline.request.variables[
      baseline.provenance.variables.findIndex(item => item.portKeys.includes(other))
    ],
  ).toMatchObject({ lower: 2, upper: 2 })
  expect(
    candidate.model.request.variables.find(
      item => item.id === fixtureValue(baseline.request.variables[2]).id,
    ),
  ).toMatchObject({ lower: 0, upper: 25 })
  expect(() => prepareCapacityAnalysis(input, source.portKey)).toThrow('delivery')
  expect(() => prepareCapacityAnalysis(analysis, target)).toThrow('delivery')
})

it('changes one boundary on a detached snapshot and preserves objectives, ratios and the baseline', () => {
  const input = compilerFixture(),
    before = structuredClone(input)
  const baseline = compileNetwork(input)
  const trial = prepareConstraintTrial(input, source, 'trial')
  expect(input).toEqual(before)
  expect(trial.model.request.objectives).toEqual(baseline.request.objectives)
  expect(trial.model.request.equalities).toEqual(baseline.request.equalities)
  expect(trial).toMatchObject({ before: 10, after: 15, unit: '个/s', resourceId: 'item:ore' })
  fixtureValue(trial.input.recipes.r).machine_name = 'changed'
  expect(fixtureValue(input.recipes.r).machine_name).toBe(
    fixtureValue(before.recipes.r).machine_name,
  )
})

it('keeps fixed installation and splitter ratios when trialing their operating bounds', () => {
  const input = compilerFixture()
  fixtureValue(input.configuration).machines.r = { installed: 2, existing: 1, operatingUpper: 1 }
  const machine = prepareConstraintTrial(
    input,
    { kind: 'operation', nodeId: 'r', upper: 3 },
    'machine',
  )
  expect(fixtureValue(machine.input.configuration).machines.r).toEqual({
    installed: 2,
    existing: 1,
    operatingUpper: 3,
  })
  expect(fixtureValue(machine.model.request.variables[0]).upper).toBe(2)
  const split = splitterFixture()
  splitterNode(split.nodes.find(node => node.id === 'f')).data.capacity = 5
  const trial = prepareConstraintTrial(split, { kind: 'splitter', nodeId: 'f', upper: 10 }, 'split')
  expect(splitterNode(trial.input.nodes.find(node => node.id === 'f')).data.outputs).toEqual(
    splitterNode(split.nodes.find(node => node.id === 'f')).data.outputs,
  )
  expect(trial.model.request.equalities).toEqual(compileNetwork(split).request.equalities)
})

it('updates every declaration of the selected shared capacity pool in quantity units', () => {
  const input = compilerFixture()
  for (const id of ['a', 'b']) {
    fixtureValue(input.recipes.r).inputs.push({
      portId: id,
      category: 'item',
      id: 'service',
      amount: 1,
      routing_mode: 'global',
    })
    fixtureValue(input.configuration).ports[portKey('r', id)] = {
      scopeId: 'document',
      busId: 'pool',
      semantics: { kind: 'capacity', available: 5 },
    }
  }
  const trial = prepareConstraintTrial(
    input,
    { kind: 'capacity', portKey: portKey('r', 'a'), upper: 8 },
    'pool',
  )
  expect(trial.unit).toBe('个')
  expect(
    fixtureValue(fixtureValue(trial.input.configuration).ports[portKey('r', 'b')]).semantics,
  ).toEqual({
    kind: 'capacity',
    available: 8,
  })
  expect(
    fixtureValue(fixtureValue(input.configuration).ports[portKey('r', 'a')]).semantics,
  ).toEqual({
    kind: 'capacity',
    available: 5,
  })
  expect(() =>
    prepareConstraintTrialGroup(
      input,
      [
        { kind: 'capacity', portKey: portKey('r', 'a'), upper: 8 },
        { kind: 'capacity', portKey: portKey('r', 'b'), upper: 9 },
      ],
      'duplicate-pool',
    ),
  ).toThrow('only once')
})

it('compiles and dispatches joint increases together while preserving baseline and failure atomicity', async () => {
  const input = compilerFixture()
  fixtureValue(input.configuration).machines.r = { installed: null, operatingUpper: 10 }
  const operation = { kind: 'operation' as const, nodeId: 'r', upper: 15 }
  const before = structuredClone(input)
  const group = prepareConstraintTrialGroup(input, [source, operation], 'joint')
  expect(group.changes.map(item => [item.before, item.after])).toEqual([
    [10, 15],
    [10, 15],
  ])
  expect(group.model.request.variables.slice(0, 2).map(item => item.upper)).toEqual([15, 15])
  expect(group.model.request.objectives).toEqual(compileNetwork(input).request.objectives)
  expect(() =>
    prepareConstraintTrialGroup(input, [source, { ...operation, upper: 0 }], 'invalid'),
  ).toThrow('increase')
  expect(() =>
    prepareConstraintTrialGroup(input, [source, { ...source, upper: 20 }], 'duplicate'),
  ).toThrow('only once')
  expect(input).toEqual(before)
  const solve = vi.fn<Solve>(infeasible)
  const result = await runConstraintTrials({
    input,
    objectiveId: 'priority:0',
    changes: [source, operation],
    mode: 'joint',
    requestPrefix: 'joint',
    budgetMs: 1000,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    solve,
  })
  expect(solve.mock.calls.map(([request]) => request.request_id)).toEqual([
    'joint:baseline',
    'joint:0',
  ])
  expect(result.trials).toHaveLength(1)
  expect(fixtureValue(result.trials[0]).trial.changes).toHaveLength(2)
})

it('rejects unbounded, nonincreasing and fixed-delivery targets before dispatch', () => {
  const input = compilerFixture()
  expect(() => prepareConstraintTrial(input, { ...source, upper: 10 }, 'x')).toThrow('increase')
  expect(() => prepareConstraintTrial(input, { ...source, upper: Infinity }, 'x')).toThrow('finite')
  fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 10,
    capacity: 10,
  }
  expect(() =>
    prepareConstraintTrial(input, { kind: 'boundary', portKey: portKey('t', 't'), upper: 15 }, 'x'),
  ).toThrow('target')
})

it('reports tradeoffs across all priorities and withholds ranking for incomplete optimization', () => {
  const model = compileNetwork(compilerFixture())
  const before = LPResponseSchema.parse(fixtureValue(responses[0]).response)
  const after = structuredClone(before)
  requireSolution(before.solution).values = [5, 5, 5]
  requireSolution(after.solution).values = [10, 10, 10]
  const comparison = compareTrialObjectives(model.request, before, after)
  expect(comparison.map(item => item.conclusion)).toEqual(['improved', 'worsened'])
  requireSolution(after.solution).values = [5, 5, 5]
  expect(compareTrialObjectives(model.request, before, after).map(item => item.conclusion)).toEqual(
    ['unchanged', 'unchanged'],
  )
  after.status = 'limit_reached'
  expect(
    compareTrialObjectives(model.request, before, after).every(
      item => item.conclusion === 'unproven',
    ),
  ).toBe(true)
})

it('uses unique identities and independent candidates without writing the input', async () => {
  const input = compilerFixture(),
    before = structuredClone(input)
  const solve = vi.fn<Solve>(infeasible)
  const result = await runConstraintTrials({
    input,
    objectiveId: 'priority:0',
    changes: [source, { ...source, upper: 20 }],
    requestPrefix: 'run',
    budgetMs: 1000,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    solve,
  })
  expect(result.status).toBe('complete')
  expect(result.trials.map(item => fixtureValue(item.trial.changes[0]).before)).toEqual([10, 10])
  expect(solve.mock.calls.map(([request]) => request.request_id)).toEqual([
    'run:baseline',
    'run:0',
    'run:1',
  ])
  expect(input).toEqual(before)
})

it('discards a superseded in-flight response and does not dispatch further trials', async () => {
  let current = true
  /**
   * Expire the active generation during a solve.
   * @param request - Trial request to correlate with the response.
   * @returns A promise resolving to infeasible evidence after expiration.
   */
  const solve = vi.fn<Solve>(request => {
    current = false
    return infeasible(request)
  })
  const result = await runConstraintTrials({
    input: compilerFixture(),
    objectiveId: 'priority:0',
    changes: [source],
    requestPrefix: 'cancel',
    budgetMs: 1000,
    /**
     * Read the fixture's mutable generation flag.
     * @returns Whether the simulated generation is still current.
     */
    isCurrent: () => current,
    solve,
  })
  expect(result).toEqual({
    status: 'cancelled',
    objectiveId: 'priority:0',
    plannedTrials: 1,
    trials: [],
  })
  expect(solve).toHaveBeenCalledOnce()
})

it('stops at the shared deadline', async () => {
  let clock = 0
  /**
   * Move the simulated clock to the request deadline.
   * @param request - Trial request to correlate with the response.
   * @returns A promise resolving to infeasible evidence at the deadline.
   */
  const solve = vi.fn<Solve>(request => {
    clock = 100
    return infeasible(request)
  })
  const options = {
    input: compilerFixture(),
    objectiveId: 'priority:0',
    changes: [source],
    requestPrefix: 'budget',
    budgetMs: 100,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
  }
  expect(
    (
      await runConstraintTrials({
        ...options,
        solve,
        /**
         * Read the simulated clock used by the deadline check.
         * @returns Current simulated elapsed milliseconds.
         */
        now: () => clock,
      })
    ).status,
  ).toBe('budget_exhausted')
  expect(solve).toHaveBeenCalledOnce()
})

it('retains completed evidence when transport reaches the deadline and preserves earlier errors', async () => {
  let clock = 0
  const failure = new Error('transport failed')
  /**
   * Resolve the first trial and inject a failure at the second trial's deadline.
   * @param request - Trial request whose suffix identifies its sequence.
   * @returns Infeasible evidence for the first request or a rejected promise for the second.
   */
  const solve = vi.fn<Solve>(request => {
    if (request.request_id.endsWith(':1')) {
      clock = 100
      return Promise.reject(failure)
    }
    return infeasible(request)
  })
  const options = {
    input: compilerFixture(),
    objectiveId: 'priority:0',
    changes: [source, { ...source, upper: 20 }],
    requestPrefix: 'deadline',
    budgetMs: 100,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    /**
     * Read the simulated clock used by the deadline check.
     * @returns Current simulated elapsed milliseconds.
     */
    now: () => clock,
  }
  const result = await runConstraintTrials({ ...options, solve })
  expect(result.status).toBe('budget_exhausted')
  expect(result.baseline).toBeDefined()
  expect(result.trials).toHaveLength(1)
  expect(solve).toHaveBeenCalledTimes(3)
  clock = 0
  await expect(
    runConstraintTrials({ ...options, solve: vi.fn<Solve>().mockRejectedValue(failure) }),
  ).rejects.toBe(failure)
  expect(
    await runConstraintTrials({
      ...options,
      /**
       * Advance the test clock before rejecting the solve.
       * @returns A promise rejected with the injected solve failure.
       */
      solve: () => {
        clock = 100
        return Promise.reject(failure)
      },
      /**
       * Check whether the simulated clock still identifies the original generation.
       * @returns Whether the clock still has its initial value.
       */
      isCurrent: () => clock === 0,
    }),
  ).toEqual({ status: 'cancelled', objectiveId: 'priority:0', plannedTrials: 2, trials: [] })
})

/**
 * Require a solved fixture while retaining the original solution object.
 * @param solution - The fixture response's solution.
 * @returns The existing solution.
 */
function requireSolution<T>(solution: T | null): T {
  if (solution === null) throw new Error('Expected a solved fixture')
  return solution
}
