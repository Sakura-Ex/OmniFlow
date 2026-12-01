import { fixtureValue } from '../../../fixtures/assertions'
import { splitterNode } from '../../../fixtures/graphNodes'
import { expect, it, vi } from 'vitest'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import responses from '../../../fixtures/diagnostics/responses.json'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import installationResponses from '../../../fixtures/compiler/installation-responses.json'
import {
  parameterScanValues,
  prepareParameterScanPoint,
  runParameterScan,
  type ScanParameter,
} from './parameterScan'
import { compileNetwork } from './networkCompiler'
import { portKey } from '@/common/utils/portAddress'
import { prepareConstraintTrial } from './constraintTrial'

const source: ScanParameter = { kind: 'boundary', portKey: portKey('s', 's') }
/** Resolve a solver response while preserving request identity and rejection semantics. */
type Solve = (request: LPRequest) => Promise<LPResponse>

// Parse inside the executor so fixture errors reject rather than escape synchronously.
/**
 * Return infeasible evidence correlated to the scan point.
 * @param request - Scan request providing the correlation identity.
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

it('produces the same candidate from scanning and expansion for every adjustable bound kind', () => {
  const machine = compilerFixture()
  fixtureValue(machine.configuration).machines.r = { installed: 3, existing: 1, operatingUpper: 10 }
  const splitter = splitterFixture()
  splitterNode(splitter.nodes[0]).data.capacity = 5
  const delivery = compilerFixture()
  fixtureValue(fixtureValue(delivery.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'maximize',
    amount: 0,
    capacity: 5,
    objective: { priority: 0, weight: 1, scale: 1 },
  }
  const spill = compilerFixture()
  fixtureValue(fixtureValue(spill.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'spill',
    capacity: 5,
    cost: { priority: 2, weight: 3, scale: 2 },
  }
  const pool = compilerFixture()
  for (const id of ['a', 'b']) {
    fixtureValue(pool.recipes.r).inputs.push({
      portId: id,
      category: 'item',
      id: 'service',
      amount: 1,
      routing_mode: 'global',
    })
    fixtureValue(pool.configuration).ports[portKey('r', id)] = {
      scopeId: 'document',
      busId: 'pool',
      semantics: { kind: 'capacity', available: 5 },
    }
  }
  const cases: Array<{ input: typeof machine; parameter: ScanParameter }> = [
    { input: machine, parameter: { kind: 'operation', nodeId: 'r' } },
    { input: splitter, parameter: { kind: 'splitter', nodeId: 'f' } },
    { input: compilerFixture(), parameter: source },
    { input: delivery, parameter: { kind: 'boundary', portKey: portKey('t', 't') } },
    { input: spill, parameter: { kind: 'boundary', portKey: portKey('t', 't') } },
    { input: pool, parameter: { kind: 'capacity', portKey: portKey('r', 'a') } },
  ]
  for (const { input, parameter } of cases) {
    const original = structuredClone(input),
      baseline = compileNetwork(input)
    const trial = prepareConstraintTrial(input, { ...parameter, upper: 20 }, 'same-candidate')
    const scan = prepareParameterScanPoint(input, parameter, 20, 'same-candidate')
    expect(scan).toEqual(trial)
    expect(scan.model.request.objectives).toEqual(baseline.request.objectives)
    expect(scan.model.request.equalities).toEqual(baseline.request.equalities)
    expect(scan.model.request.inequalities.entries).toEqual(baseline.request.inequalities.entries)
    expect(scan.model.provenance).toEqual(baseline.provenance)
    expect(input).toEqual(original)
  }
})

it('shares address, finite-bound and exact-target rejection while retaining each exploration direction', () => {
  const input = compilerFixture(),
    splitter = splitterFixture()
  fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 5,
    capacity: 10,
  }
  const invalid: Array<{ input: typeof input; parameter: ScanParameter }> = [
    { input, parameter: { kind: 'operation', nodeId: 'r' } },
    { input, parameter: { kind: 'operation', nodeId: 'missing' } },
    { input, parameter: { kind: 'splitter', nodeId: 'missing' } },
    { input: splitter, parameter: { kind: 'splitter', nodeId: 'f' } },
    { input, parameter: { kind: 'boundary', portKey: 'missing' } },
    { input, parameter: { kind: 'boundary', portKey: portKey('t', 't') } },
    { input, parameter: { kind: 'capacity', portKey: portKey('s', 's') } },
  ]
  for (const { input: baseline, parameter } of invalid) {
    const original = structuredClone(baseline)
    expect(() => prepareConstraintTrial(baseline, { ...parameter, upper: 20 }, 'invalid')).toThrow()
    expect(() => prepareParameterScanPoint(baseline, parameter, 20, 'invalid')).toThrow()
    expect(baseline).toEqual(original)
  }
  for (const value of [0, 5, 10]) {
    expect(() => prepareConstraintTrial(input, { ...source, upper: value }, 'decrease')).toThrow(
      'increase',
    )
    expect(prepareParameterScanPoint(input, source, value, 'decrease').after).toBe(value)
  }
})

it('creates inclusive finite sampling grids and refuses invalid or indistinguishable samples', () => {
  expect(parameterScanValues(0, 10, 3)).toEqual([0, 5, 10])
  expect(parameterScanValues(0.1, 0.3, 3)).toEqual([0.1, 0.2, 0.3])
  expect(parameterScanValues(0, Number.MAX_VALUE, 31)).toHaveLength(31)
  for (const args of [
    [-1, 10, 3],
    [0, Infinity, 3],
    [10, 0, 3],
    [1, 1, 3],
    [0, 10, 1],
    [0, 10, 32],
    [0, 10, 2.5],
    [1, 1 + Number.EPSILON, 3],
  ]) {
    expect(() => parameterScanValues(...(args as [number, number, number]))).toThrow()
  }
})

it('samples operation downwards and upwards while retaining fixed installation, inventory and all objectives', () => {
  const input = compilerFixture()
  fixtureValue(input.configuration).machines.r = { installed: 3, existing: 1, operatingUpper: 10 }
  const original = structuredClone(input),
    model = compileNetwork(input)
  for (const value of [0, 1, 10, 20]) {
    const point = prepareParameterScanPoint(
      input,
      { kind: 'operation', nodeId: 'r' },
      value,
      `sample:${value}`,
    )
    expect(point).toMatchObject({ before: 10, after: value, unit: 'operating_equivalent' })
    expect(fixtureValue(point.input.configuration).machines.r).toEqual({
      installed: 3,
      existing: 1,
      operatingUpper: value,
    })
    expect(
      fixtureValue(point.model.request.variables.find(item => item.id === 'operation:r')).upper,
    ).toBe(Math.min(value, 3))
    expect(point.model.request.objectives).toEqual(model.request.objectives)
  }
  expect(input).toEqual(original)
})

it('changes splitter throughput without changing allocation ratios or target definitions', () => {
  const input = splitterFixture()
  splitterNode(input.nodes[0]).data.capacity = 8
  const original = structuredClone(input)
  const point = prepareParameterScanPoint(input, { kind: 'splitter', nodeId: 'f' }, 2, 'splitter:0')
  expect(point).toMatchObject({ before: 8, after: 2, resourceId: 'item:ore' })
  expect(splitterNode(point.input.nodes[0]).data.outputs).toEqual(
    splitterNode(input.nodes[0]).data.outputs,
  )
  expect(
    fixtureValue(point.model.request.variables.find(item => item.id === 'splitter:f')).upper,
  ).toBe(2)
  expect(input).toEqual(original)
})

it('updates every declaration in a shared capacity pool using quantity rather than rate units', () => {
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
  const point = prepareParameterScanPoint(
    input,
    { kind: 'capacity', portKey: portKey('r', 'a') },
    0,
    'pool:0',
  )
  expect(point).toMatchObject({ before: 5, after: 0, unit: '个', resourceId: 'item:service' })
  for (const id of ['a', 'b']) {
    expect(
      fixtureValue(fixtureValue(point.input.configuration).ports[portKey('r', id)]).semantics,
    ).toEqual({
      kind: 'capacity',
      available: 0,
    })
    expect(
      fixtureValue(fixtureValue(input.configuration).ports[portKey('r', id)]).semantics,
    ).toEqual({
      kind: 'capacity',
      available: 5,
    })
  }
})

it('rejects missing, unbounded and exact-delivery selections before dispatch', async () => {
  const input = compilerFixture(),
    solve = vi.fn<Solve>(infeasible)
  fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 5,
    capacity: 10,
  }
  for (const parameter of [
    { kind: 'operation', nodeId: 'r' },
    { kind: 'operation', nodeId: 'missing' },
    { kind: 'boundary', portKey: portKey('t', 't') },
    { kind: 'capacity', portKey: portKey('s', 's') },
  ] as ScanParameter[]) {
    await expect(
      runParameterScan({
        input,
        parameter,
        min: 0,
        max: 10,
        samples: 3,
        requestPrefix: 'invalid',
        budgetMs: 1000,
        solve,
        /**
         * Keep this fixture generation current throughout the operation.
         * @returns True for the entire simulated run.
         */
        isCurrent: () => true,
      }),
    ).rejects.toThrow()
  }
  expect(solve).not.toHaveBeenCalled()
  expect(() => prepareParameterScanPoint(input, source, -1, 'bad')).toThrow('nonnegative')
})

it('captures each sample from the original inputs, binds unique requests and retains per-point solver status', async () => {
  const input = compilerFixture(),
    parameter = { ...source },
    original = structuredClone(input)
  /**
   * Edit the original inputs during the scan to exercise snapshot isolation.
   * @param request - Request for the compiled scan point.
   * @returns A promise resolving to infeasible evidence for the point.
   */
  const solve = vi.fn<Solve>((request: LPRequest) => {
    fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
      kind: 'source',
      capacity: 999,
    }
    parameter.portKey = 'later-change'
    options.requestPrefix = 'later-prefix'
    options.samples = 31
    return infeasible(request)
  })
  const options = {
    input,
    parameter,
    min: 0,
    max: 20,
    samples: 3,
    requestPrefix: 'scan',
    budgetMs: 1000,
    solve,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
  }
  const result = await runParameterScan(options)
  expect(result).toMatchObject({ status: 'complete', before: 10, values: [0, 10, 20] })
  expect(result.points.map(point => point.status)).toEqual([
    'infeasible',
    'infeasible',
    'infeasible',
  ])
  expect(solve.mock.calls.map(([request]) => request.request_id)).toEqual([
    'scan:0',
    'scan:1',
    'scan:2',
  ])
  expect(
    solve.mock.calls.map(
      ([request]) =>
        fixtureValue(
          request.variables.find(variable => variable.id === `source:${portKey('s', 's')}`),
        ).upper,
    ),
  ).toEqual([0, 10, 20])
  expect(
    result.points.every(
      point =>
        fixtureValue(point.input.recipes.r).duration_seconds ===
        fixtureValue(original.recipes.r).duration_seconds,
    ),
  ).toBe(true)
  expect(solve.mock.calls.map(([request]) => request.objectives)).toEqual(
    Array(3).fill([
      {
        id: 'priority:0',
        priority: 0,
        coefficients: [{ col: 2, value: -1 }],
        normalization_scale: 1,
        abs_tolerance: 1e-8,
        rel_tolerance: 1e-9,
      },
      {
        id: 'priority:10',
        priority: 10,
        coefficients: [{ col: 0, value: 1 }],
        normalization_scale: 1,
        abs_tolerance: 1e-8,
        rel_tolerance: 1e-9,
      },
    ]),
  )
  fixtureValue(fixtureValue(result.points[0]).input.recipes.r).duration_seconds = 500
  expect(fixtureValue(fixtureValue(result.points[1]).input.recipes.r).duration_seconds).toBe(1)
})

it('records local invalid input separately and continues solving the remaining valid range', async () => {
  const input = compilerFixture()
  fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'at_least',
    amount: 5,
    capacity: 10,
  }
  const solve = vi.fn<Solve>(infeasible)
  const result = await runParameterScan({
    input,
    parameter: { kind: 'boundary', portKey: portKey('t', 't') },
    min: 0,
    max: 10,
    samples: 3,
    requestPrefix: 'lower-bound',
    budgetMs: 1000,
    solve,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
  })
  expect(result.points.map(point => point.status)).toEqual([
    'invalid_input',
    'infeasible',
    'infeasible',
  ])
  expect(result.points[0]).toMatchObject({ value: 0, model: null, response: null })
  expect(fixtureValue(result.points[0]).error).toBeTypeOf('string')
  expect(solve.mock.calls.map(([request]) => request.request_id)).toEqual([
    'lower-bound:1',
    'lower-bound:2',
  ])
})

it('discards cancelled evidence and retains only completed points when the total deadline expires', async () => {
  const input = compilerFixture(),
    options = {
      input,
      parameter: source,
      min: 0,
      max: 10,
      samples: 3,
      requestPrefix: 'bounded',
      budgetMs: 100,
    }
  let current = true
  /**
   * Expire the active generation during the second scan point.
   * @param request - Scan request whose suffix identifies the point.
   * @returns A promise resolving to infeasible evidence for the point.
   */
  const solve = vi.fn<Solve>(request => {
    if (request.request_id.endsWith(':1')) current = false
    return infeasible(request)
  })
  const cancelled = await runParameterScan({
    ...options,
    solve,
    /**
     * Read the fixture's mutable generation flag.
     * @returns Whether the simulated generation is still current.
     */
    isCurrent: () => current,
  })
  expect(cancelled).toMatchObject({ status: 'cancelled', points: [] })
  expect(solve).toHaveBeenCalledTimes(2)
  let clock = 0
  const partial = await runParameterScan({
    ...options,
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
     * Advance the simulated solve clock and return infeasible evidence.
     * @param request - Scan request for the point that consumes simulated time.
     * @returns A promise resolving to infeasible evidence for the point.
     */
    solve: request => {
      clock += 60
      return infeasible(request)
    },
  })
  expect(partial.status).toBe('budget_exhausted')
  expect(partial.points.map(point => point.value)).toEqual([0])
})

it('handles cancellation and deadline failures during response-body reading without accepting late evidence', async () => {
  const options = {
    input: compilerFixture(),
    parameter: source,
    min: 0,
    max: 10,
    samples: 3,
    requestPrefix: 'body',
    budgetMs: 1000,
  }
  let current = true
  /**
   * Simulate cancellation interrupting response-body reading.
   * @param request - Request accepted by the solver mock.
   * @returns A rejected promise after marking the scan stale.
   */
  const cancelSolve = vi.fn<Solve>(request => {
    void request
    current = false
    return Promise.reject(new Error('body interrupted'))
  })
  expect(
    await runParameterScan({
      ...options,
      solve: cancelSolve,
      /**
       * Read the fixture's mutable generation flag.
       * @returns Whether the simulated generation is still current.
       */
      isCurrent: () => current,
    }),
  ).toMatchObject({ status: 'cancelled', points: [] })
  expect(cancelSolve).toHaveBeenCalledTimes(1)
  let clock = 0
  /**
   * Reject the second scan point after advancing the clock past the deadline.
   * @param request - Scan request whose suffix identifies the point.
   * @returns Infeasible evidence for the first point or a rejected promise for the second.
   */
  const delayed = vi.fn<Solve>(request => {
    if (request.request_id.endsWith(':1')) {
      clock = 1001
      return Promise.reject(new Error('body interrupted'))
    }
    return infeasible(request)
  })
  const result = await runParameterScan({
    ...options,
    solve: delayed,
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
  })
  expect(result.status).toBe('budget_exhausted')
  expect(result.points.map(point => point.value)).toEqual([0])
  expect(delayed).toHaveBeenCalledTimes(2)
  await expect(
    runParameterScan({
      ...options,
      solve: vi.fn<Solve>().mockRejectedValue(new Error('Invalid JSON')),
      /**
       * Keep this fixture generation current throughout the operation.
       * @returns True for the entire simulated run.
       */
      isCurrent: () => true,
    }),
  ).rejects.toThrow('Invalid JSON')
})

it('sends no request after prior cancellation or an exhausted compilation budget and bounds remaining request time', async () => {
  const options = {
    input: compilerFixture(),
    parameter: source,
    min: 0,
    max: 10,
    samples: 3,
    requestPrefix: 'time',
    budgetMs: 100,
  }
  const solve = vi.fn<Solve>(infeasible)
  expect(
    await runParameterScan({
      ...options,
      solve,
      /**
       * Simulate an already expired generation.
       * @returns False to model a stale generation.
       */
      isCurrent: () => false,
    }),
  ).toMatchObject({
    status: 'cancelled',
    points: [],
  })
  let clock = -100
  expect(
    await runParameterScan({
      ...options,
      solve,
      /**
       * Keep this fixture generation current throughout the operation.
       * @returns True for the entire simulated run.
       */
      isCurrent: () => true,
      /**
       * Advance the scan clock on each time read.
       * @returns Simulated elapsed milliseconds after adding 100.
       */
      now: () => {
        clock += 100
        return clock
      },
    }),
  ).toMatchObject({ status: 'budget_exhausted', points: [] })
  expect(solve).not.toHaveBeenCalled()
  clock = 0
  /**
   * Charge each solve 20 simulated milliseconds.
   * @param request - Scan request to correlate with the response.
   * @returns A promise resolving to infeasible evidence after advancing the clock.
   */
  const boundedSolve = vi.fn<Solve>(request => {
    clock += 20
    return infeasible(request)
  })
  const result = await runParameterScan({
    ...options,
    solve: boundedSolve,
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
  })
  expect(result.status).toBe('complete')
  expect(boundedSolve.mock.calls.map(([request]) => request.solver_options.time_limit_ms)).toEqual([
    100, 80, 60,
  ])
})

it('retains verified feasible and limited results without promoting them to a scan ranking', async () => {
  const { id, input } = fixtureValue(installationInputs(compilerFixture)[0])
  const evidence = fixtureValue(installationResponses.find(item => item.id === id)).response
  const result = await runParameterScan({
    input,
    parameter: source,
    min: 2,
    max: 3,
    samples: 2,
    requestPrefix: 'verified',
    budgetMs: 1000,
    /**
     * Keep this fixture generation current throughout the operation.
     * @returns True for the entire simulated run.
     */
    isCurrent: () => true,
    /**
     * Return the fixture solution under the submitted request identity.
     * @param request - Scan point request providing the correlation identity.
     * @returns A promise resolving to the recorded feasible or limited response with matching identity.
     */
    solve: request =>
      new Promise<LPResponse>(resolve =>
        resolve(
          LPResponseSchema.parse({
            ...evidence,
            request_id: request.request_id,
            document_revision: request.document_revision,
            compiler_fingerprint: request.compiler_fingerprint,
            ...(request.request_id.endsWith(':1')
              ? { status: 'limit_reached', objective_results: [] }
              : {}),
          }),
        ),
      ),
  })
  expect(result.status).toBe('complete')
  expect(result.points.map(point => point.status)).toEqual(['success', 'limit_reached'])
  expect(result.points.map(point => point.response?.solution?.values)).toEqual([
    [1.2, 1.2, 1.2],
    [1.2, 1.2, 1.2],
  ])
})
