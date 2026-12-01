import { expect, it, vi } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import solverResponses from '../../../fixtures/compiler/installation-responses.json'
import { fixtureValue } from '../../../fixtures/assertions'
import responses from '../../../fixtures/diagnostics/responses.json'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import { compileNetwork } from './networkCompiler'
import { readCalculationResponse } from './calculationClient'
import {
  compareScenarioObjectives,
  compareScenarioQuantities,
  compareScenarioInstallations,
  runScenarioComparison,
} from './scenarioComparison'

/**
 * Parse recorded solver evidence for the comparison.
 * @returns Validated shared LP response for the comparison.
 */
const response = () => LPResponseSchema.parse(fixtureValue(responses[0]).response)
/**
 * Correlate an infeasible fixture response to the current request.
 * @param request - Scenario request providing the correlation identity.
 * @returns Validated infeasible response matching the given request.
 */
const infeasible = (request: LPRequest) =>
  LPResponseSchema.parse({
    ...fixtureValue(responses[0]).original,
    request_id: request.request_id,
    document_revision: request.document_revision,
    compiler_fingerprint: request.compiler_fingerprint,
    model_stats: null,
  })

it('evaluates each final vector with its own columns and compares stable objective identities', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  const before = response(),
    after = response()
  requireSolution(before.solution).values = [5, 6, 7]
  requireSolution(after.solution).values = [9, 8, 7]
  candidate.request.variables.reverse()
  candidate.provenance.variables.reverse()
  candidate.request.objectives.forEach(objective =>
    objective.coefficients.forEach(term => {
      term.col = 2 - term.col
    }),
  )
  const result = compareScenarioObjectives(
    { model, response: before },
    { model: candidate, response: after },
  )
  expect(result.map(item => item.delta)).toEqual([-2, 2])
  expect(result.map(item => item.conclusion)).toEqual(['improved', 'worsened'])
  after.status = 'limit_reached'
  expect(
    compareScenarioObjectives(
      { model, response: before },
      { model: candidate, response: after },
    ).every(item => item.conclusion === 'unproven'),
  ).toBe(true)
})

it('keeps proven idle objectives unchanged when fixed installation differs', async () => {
  const inputs = installationInputs(compilerFixture)
  const baselineId = 'T24-idle-automatic-installation',
    candidateId = 'T24-idle-fixed-installation'
  const baseline = compileNetwork(fixtureValue(inputs.find(item => item.id === baselineId)).input)
  const candidate = compileNetwork(fixtureValue(inputs.find(item => item.id === candidateId)).input)
  const before = await readCalculationResponse(
    Response.json(fixtureValue(solverResponses.find(item => item.id === baselineId)).response),
    baseline.request,
  )
  const after = await readCalculationResponse(
    Response.json(fixtureValue(solverResponses.find(item => item.id === candidateId)).response),
    candidate.request,
  )
  expect(baseline.configuration.machines.r).toBeUndefined()
  expect(candidate.configuration.machines.r).toMatchObject({ installed: 3 })
  expect(before.status).toBe('success')
  expect(after.status).toBe('success')
  expect(
    compareScenarioObjectives(
      { model: baseline, response: before },
      { model: candidate, response: after },
    ),
  ).toEqual([{ id: 'priority:10', baseline: 0, candidate: 0, delta: 0, conclusion: 'unchanged' }])
})

it('withholds differences for changed objective weights, priorities, resources and unit environments', () => {
  const model = compileNetwork(compilerFixture())
  for (const mutate of [
    (candidate: typeof model) => {
      fixtureValue(fixtureValue(candidate.request.objectives[0]).coefficients[0]).value *= 2
    },
    (candidate: typeof model) => {
      fixtureValue(candidate.request.objectives[0]).priority = 9
    },
    (candidate: typeof model) => {
      fixtureValue(candidate.ports.find(port => port.nodeId === 't')).resourceId = 'item:other'
    },
    (candidate: typeof model) => {
      candidate.environment.ticksPerSecond = 60
    },
  ]) {
    const candidate = structuredClone(model)
    mutate(candidate)
    const result = compareScenarioObjectives(
      { model, response: response() },
      { model: candidate, response: response() },
    )
    expect(result.every(item => item.conclusion === 'incomparable' && item.delta === null)).toBe(
      true,
    )
    expect(result.every(item => item.baseline !== null && item.candidate !== null)).toBe(true)
  }
})

it('keeps missing solutions unknown and never treats them as zero', () => {
  const model = compileNetwork(compilerFixture()),
    missing = LPResponseSchema.parse(fixtureValue(responses[0]).original)
  const result = compareScenarioObjectives(
    { model, response: response() },
    { model, response: missing },
  )
  expect(
    result.every(
      item => item.candidate === null && item.delta === null && item.conclusion === 'unproven',
    ),
  ).toBe(true)
})

it('captures both inputs before dispatch, validates separate responses and preserves original inputs', async () => {
  const baseline = compilerFixture(),
    candidate = compilerFixture(),
    original = structuredClone(baseline)
  const expected = compileNetwork(candidate).fingerprint
  /**
   * Edit the original candidate after the comparison submits its request.
   * @param request - Scenario request to correlate with the response.
   * @returns A promise resolving to infeasible evidence for that scenario.
   */
  const solve = vi.fn(
    (request: LPRequest) =>
      new Promise<LPResponse>(resolve => {
        fixtureValue(candidate.recipes.r).duration_seconds = 100
        resolve(infeasible(request))
      }),
  )
  const pending = runScenarioComparison({
    baseline,
    candidate,
    requestPrefix: 'compare',
    budgetMs: 1000,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    solve,
  })
  expect(candidate.recipes.r).toMatchObject({ duration_seconds: 100 })
  expect(solve).toHaveBeenCalledTimes(1)
  expect(solve.mock.results[0]?.value).toBeInstanceOf(Promise)
  const result = await pending
  expect(solve.mock.calls.map(([request]) => request.request_id)).toEqual([
    'compare:0',
    'compare:1',
  ])
  expect(result.candidate?.model.fingerprint).toBe(expected)
  expect(result.objectives.every(item => item.delta === null)).toBe(true)
  expect(baseline).toEqual(original)
})

it('discards cancelled responses and bounds total time', async () => {
  const input = compilerFixture()
  const options = { baseline: input, candidate: input, requestPrefix: 'compare', budgetMs: 1000 }
  let current = true
  /**
   * Expire the active comparison while solver evidence is pending.
   * @param request - Scenario request to correlate with the response.
   * @returns A promise resolving to infeasible evidence after expiration.
   */
  const solve = vi.fn(
    (request: LPRequest) =>
      new Promise<LPResponse>(resolve => {
        current = false
        resolve(infeasible(request))
      }),
  )
  const cancelled = runScenarioComparison({
    ...options,
    /**
     * Read the fixture's mutable generation flag.
     * @returns Whether the simulated generation is still current.
     */
    isCurrent: () => current,
    solve,
  })
  expect(current).toBe(false)
  expect(await cancelled).toEqual({ status: 'cancelled', objectives: [] })
  expect(solve).toHaveBeenCalledTimes(1)
  let clock = 0
  const partial = await runScenarioComparison({
    ...options,
    /**
     * Read the simulated clock used by the deadline check.
     * @returns Current simulated elapsed milliseconds.
     */
    now: () => clock,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    /**
     * Return simulated evidence while advancing the comparison clock.
     * @param request - Scenario request whose sequence suffix controls clock advancement.
     * @returns A promise resolving to infeasible evidence for that scenario.
     */
    solve: request =>
      new Promise<LPResponse>(resolve => {
        if (request.request_id.endsWith(':1')) clock = 1001
        resolve(infeasible(request))
      }),
  })
  expect(partial.status).toBe('budget_exhausted')
  expect(partial.baseline).toBeDefined()
  expect(partial.candidate).toBeUndefined()
})

it('aligns numerical quantities by variable identity across column permutations without ranking', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  const before = response(),
    after = response()
  requireSolution(before.solution).values = [2, 3, 4]
  candidate.request.variables.reverse()
  candidate.provenance.variables.reverse()
  requireSolution(after.solution).values = [4, 5, 2]
  after.status = 'limit_reached'
  const rows = compareScenarioQuantities(
    { model, response: before },
    { model: candidate, response: after },
  )
  expect(rows.map(row => row.delta)).toEqual([0, 2, 0])
  expect(rows.every(row => row.comparable)).toBe(true)
  expect(fixtureValue(rows[0]).baseline).toMatchObject({ kind: 'operation', nodeId: 'r', value: 2 })
  expect(fixtureValue(rows[0]).candidate).toMatchObject({
    kind: 'operation',
    nodeId: 'r',
    value: 2,
  })
})

it('distinguishes absent quantities from present variables with an unknown solution', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  const before = response(),
    after = response()
  const oldId = fixtureValue(candidate.request.variables[1]).id
  fixtureValue(candidate.request.variables[1]).id = 'new-source'
  after.solution = null
  const rows = compareScenarioQuantities(
    { model, response: before },
    { model: candidate, response: after },
  )
  expect(rows.find(row => row.id === oldId)).toMatchObject({
    candidate: null,
    comparable: false,
    delta: null,
  })
  expect(rows.find(row => row.id === 'new-source')).toMatchObject({
    baseline: null,
    candidate: { value: null },
    comparable: false,
    delta: null,
  })
  expect(rows.find(row => row.id === 'operation:r')).toMatchObject({
    candidate: { value: null },
    comparable: true,
    delta: null,
  })
})

it('withholds quantity deltas for changed meanings and environments while retaining each side', () => {
  const model = compileNetwork(compilerFixture())
  for (const mutate of [
    (candidate: typeof model) => {
      candidate.ports.forEach(port => {
        port.resourceId = 'item:other'
      })
    },
    (candidate: typeof model) => {
      candidate.ports.forEach(port => {
        port.unit = [{ baseUnitId: 'g', exponent: 1 }]
      })
    },
    (candidate: typeof model) => {
      candidate.ports.forEach(port => {
        port.semantics = 'capacity'
      })
    },
    (candidate: typeof model) => {
      candidate.environment.ticksPerSecond = 60
    },
  ]) {
    const candidate = structuredClone(model)
    mutate(candidate)
    const rows = compareScenarioQuantities(
      { model, response: response() },
      { model: candidate, response: response() },
    )
    expect(rows.every(row => row.delta === null && !row.comparable)).toBe(true)
    expect(rows.every(row => row.baseline?.value !== null && row.candidate?.value !== null)).toBe(
      true,
    )
  }
})

it('projects machine policies independently and preserves unknown inventory and absent machines', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  const before = response(),
    after = response()
  for (const [compiled, solution, operation] of [
    [model, requireSolution(before.solution), 1.2],
    [candidate, requireSolution(after.solution), 2.2],
  ] as const) {
    solution.variable_ids = compiled.request.variables.map(variable => variable.id)
    solution.values = solution.variable_ids.map(() => operation)
  }
  candidate.configuration.machines.r = { installed: 4, operatingUpper: null, existing: 1 }
  const [row] = compareScenarioInstallations(
    { model, response: before },
    { model: candidate, response: after },
  )
  expect(row).toMatchObject({
    baselinePresent: true,
    candidatePresent: true,
    comparable: true,
    baseline: { planned_installed: 2, existing_installed: null, additional_installed: null },
    candidate: { planned_installed: 4, existing_installed: 1, additional_installed: 3 },
    delta: { planned_installed: 2, existing_installed: null, additional_installed: null },
  })
  after.solution = null
  expect(
    compareScenarioInstallations(
      { model, response: before },
      { model: candidate, response: after },
    )[0],
  ).toMatchObject({ candidatePresent: true, candidate: null, delta: null })
  candidate.request.variables.shift()
  candidate.provenance.variables.shift()
  expect(
    compareScenarioInstallations(
      { model, response: before },
      { model: candidate, response: after },
    )[0],
  ).toMatchObject({ candidatePresent: false, candidate: null, comparable: false, delta: null })
})

it('rejects mismatched variable and provenance dimensions through scenario comparison', () => {
  const model = compileNetwork(compilerFixture())
  model.provenance.variables.pop()
  const calculation = { model, response: response() }
  expect(() => compareScenarioQuantities(calculation, calculation)).toThrow(
    `Variable provenance dimension mismatch: ${model.provenance.variables.length} origins for ${model.request.variables.length} compiled columns`,
  )
})

it('locates a missing provenance slot in an equal-length model through scenario comparison', () => {
  const model = compileNetwork(compilerFixture())
  const column = model.provenance.variables.length - 1
  Reflect.deleteProperty(model.provenance.variables, column)
  const calculation = { model, response: response() }
  expect(() => compareScenarioQuantities(calculation, calculation)).toThrow(
    `Missing variable provenance at column ${column}`,
  )
})

it('rejects an unknown objective column through scenario comparison', () => {
  const model = compileNetwork(compilerFixture())
  const objective = fixtureValue(model.request.objectives[0])
  objective.coefficients.push({ col: model.request.variables.length, value: 1 })
  const calculation = { model, response: response() }
  expect(() => compareScenarioObjectives(calculation, calculation)).toThrow(
    'Missing objective variable at column',
  )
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
