import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it, vi } from 'vitest'
import { LPResponseSchema, type LPResponse } from '@/common/types/lp'
import { portKey } from '@/common/utils/portAddress'
import { compileNetwork } from './networkCompiler'
import { buildDiagnosticModel, explainActiveLimits, runNetworkDiagnostics } from './diagnostics'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { diagnosticCases } from '../../../fixtures/diagnostics/cases'
import models from '../../../fixtures/diagnostics/models.json'
import responses from '../../../fixtures/diagnostics/responses.json'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'

/** Keep diagnostic mocks aligned with the external runner accepted by diagnostics. */
type DiagnosticSolve = Parameters<typeof runNetworkDiagnostics>[2]['solve']

/** Build the matching original compiler model for shared diagnostic evidence.
 * @param index - Shared supply or waste fixture index.
 * @returns Original compiled infeasible network.
 */
function fixture(index = 0) {
  const input = compilerFixture()
  input.configuration!.ports[portKey('t', 't')].boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 10,
    capacity: null,
  }
  if (index === 0)
    input.configuration!.ports[portKey('s', 's')].boundary = { kind: 'source', capacity: 5 }
  else input.recipes.r.outputs.push({ portId: 'waste', category: 'item', id: 'waste', amount: 2 })
  return compileNetwork(input)
}

describe('bounded structured infeasibility diagnostics', () => {
  it('recognizes blocked splitter outlets and never fabricates finished product supply', () => {
    const input = splitterFixture()
    input.nodes = input.nodes.filter(node => node.id !== 'u')
    input.edges = input.edges.filter(edge => edge.target !== 'u')
    Reflect.deleteProperty(input.configuration!.ports, portKey('u', 'u'))
    input.configuration!.ports[portKey('t', 't')].boundary = {
      kind: 'delivery',
      mode: 'exact',
      amount: 4,
      capacity: null,
    }
    const model = compileNetwork(input)
    const diagnostic = buildDiagnosticModel(model, 'blocked-splitter', 1000)
    const blockedNet = model.ports.find(port => port.key === portKey('f', 'b'))!.netId
    const targetNet = model.ports.find(port => port.key === portKey('t', 't'))!.netId
    expect(
      diagnostic.relaxations.some(
        item => item.origin.netId === blockedNet && item.kind === 'missing_outlet',
      ),
    ).toBe(true)
    expect(
      diagnostic.relaxations.some(
        item => item.origin.netId === targetNet && item.kind === 'missing_supply',
      ),
    ).toBe(false)
    expect(
      diagnostic.relaxations
        .filter(item => item.kind === 'missing_supply')
        .every(item =>
          model.provenance.variables.some(
            origin => origin.kind === 'source' && origin.netId === item.origin.netId,
          ),
        ),
    ).toBe(true)
  })
  it('keeps the real Python fixtures identical to current compilation and diagnostic policy', () => {
    expect(diagnosticCases()).toEqual(models)
  })
  it.each([0, 1])(
    'maps real solver evidence to located deficits without replacing original infeasibility (%s)',
    async index => {
      const model = fixture(index)
      const original = LPResponseSchema.parse(responses[index].original)
      const before = structuredClone(original)
      const diagnostic = LPResponseSchema.parse(responses[index].response)
      const report = await runNetworkDiagnostics(model, original, {
        deadline: performance.now() + 1000,
        requestId: diagnostic.request_id!,
        solve: vi.fn<DiagnosticSolve>().mockResolvedValue(diagnostic),
        /**
         * Keep this fixture generation current throughout the operation.
         * @returns True for the entire simulated run.
         */
        isCurrent: () => true,
      })
      expect(report.status).toBe('explained')
      expect(report.issues).toHaveLength(1)
      expect(report.issues[0].kind).toBe(models[index].expected.kind)
      expect(report.issues[0].amount).toBeCloseTo(models[index].expected.amount)
      expect(report.issues[0].nodeIds).toContain(index === 0 ? 's' : 'r')
      expect(report.issues[0].portKeys.length).toBeGreaterThan(0)
      expect(report.issues[0].resourceId).toBe(index === 0 ? 'item:ore' : 'item:waste')
      expect(report.issues[0].unitLabel).toBe('个/s')
      expect(report.assumptions.join(' ')).toContain('多个冲突')
      expect(original).toEqual(before)
      expect('solution' in report).toBe(false)
    },
  )
  it('never relaxes unknown rows, ratio rows or original variable bounds', () => {
    const model = fixture()
    model.request.equalities.row_ids.push('unknown', 'ratio')
    model.request.equalities.rhs.push(0, 0)
    model.provenance.rows.ratio = { kind: 'ratio', portKeys: [] }
    const diagnostic = buildDiagnosticModel(model, 'test', 100)
    expect(diagnostic.relaxations.some(item => ['unknown', 'ratio'].includes(item.rowId))).toBe(
      false,
    )
    expect(diagnostic.request.variables.slice(0, model.request.variables.length)).toEqual(
      model.request.variables,
    )
    expect(diagnostic.request.objectives).toHaveLength(1)
    expect(
      diagnostic.request.variables
        .slice(model.request.variables.length)
        .every(item => item.upper === 1e6),
    ).toBe(true)
    expect(() => buildDiagnosticModel(model, 'none-allowed', 100, [])).toThrow()
  })
  it('captures unit symbols from the diagnosed environment rather than later mutable definitions', async () => {
    const model = fixture()
    model.environment = structuredClone(model.environment)
    model.environment = {
      ...model.environment,
      definitions: model.environment.definitions.map(unit =>
        unit.symbol === '个' ? { ...unit, symbol: 'piece' } : unit,
      ),
    }
    const original = LPResponseSchema.parse(responses[0].original)
    const diagnostic = LPResponseSchema.parse(responses[0].response)
    const report = await runNetworkDiagnostics(model, original, {
      deadline: performance.now() + 1000,
      requestId: diagnostic.request_id!,
      solve: vi.fn<DiagnosticSolve>().mockResolvedValue(diagnostic),
      /**
       * Keep this fixture generation current throughout the operation.
       * @returns True for the entire simulated run.
       */
      isCurrent: () => true,
    })
    expect(report.issues[0].unitLabel).toBe('piece/s')
    model.environment = { ...model.environment, definitions: [] }
    expect(report.issues[0].unitLabel).toBe('piece/s')
  })
  it('captures unit symbols from the diagnosed environment rather than later mutable definitions', async () => {
    const model = fixture()
    model.environment = structuredClone(model.environment)
    model.environment = {
      ...model.environment,
      definitions: model.environment.definitions.map(unit =>
        unit.symbol === '个' ? { ...unit, symbol: 'piece' } : unit,
      ),
    }
    const original = LPResponseSchema.parse(responses[0].original)
    const diagnostic = LPResponseSchema.parse(responses[0].response)
    const report = await runNetworkDiagnostics(model, original, {
      deadline: performance.now() + 1000,
      requestId: diagnostic.request_id!,
      solve: vi.fn<DiagnosticSolve>().mockResolvedValue(diagnostic),
      /**
       * Keep this fixture generation current throughout the operation.
       * @returns True for the entire simulated run.
       */
      isCurrent: () => true,
    })
    expect(report.issues[0].unitLabel).toBe('piece/s')
    model.environment = { ...model.environment, definitions: [] }
    expect(report.issues[0].unitLabel).toBe('piece/s')
  })
  it('relaxes only capacity inequalities and includes their explicit scale', () => {
    const model = fixture()
    model.request.inequalities = {
      row_ids: ['capacity', 'unknown'],
      rhs: [5, 1],
      entries: [{ row: 0, col: 0, value: 2 }],
    }
    model.provenance.rows.capacity = { kind: 'capacity', portKeys: [] }
    const diagnostic = buildDiagnosticModel(model, 'capacity', 100)
    const relaxation = diagnostic.relaxations.find(item => item.rowId === 'capacity')!
    expect(relaxation.kind).toBe('capacity_shortfall')
    expect(relaxation.scale).toBe(5)
    expect(diagnostic.relaxations.some(item => item.rowId === 'unknown')).toBe(false)
  })
  it('does not diagnose after the total deadline or when a newer edit supersedes the run', async () => {
    const model = fixture(),
      original = LPResponseSchema.parse(responses[0].original)
    const solve = vi.fn<DiagnosticSolve>()
    expect(
      (
        await runNetworkDiagnostics(model, original, {
          deadline: performance.now() - 1,
          requestId: 'x',
          solve,
          /**
           * Keep this fixture generation current throughout the operation.
           * @returns True for the entire simulated run.
           */
          isCurrent: () => true,
        })
      ).status,
    ).toBe('unavailable')
    expect(
      (
        await runNetworkDiagnostics(model, original, {
          deadline: performance.now() + 100,
          requestId: 'x',
          solve,
          /**
           * Simulate an already expired generation.
           * @returns False to model a stale generation.
           */
          isCurrent: () => false,
        })
      ).status,
    ).toBe('stale')
    expect(solve).not.toHaveBeenCalled()
  })
  it('keeps the original result after diagnostic failure, identity mismatch or in-flight edits', async () => {
    const model = fixture(),
      original = LPResponseSchema.parse(responses[0].original)
    const base = {
      deadline: performance.now() + 1000,
      requestId: 'diagnostic-T03',
      /**
       * Keep this fixture generation current throughout the operation.
       * @returns True for the entire simulated run.
       */
      isCurrent: () => true,
    }
    expect(
      (
        await runNetworkDiagnostics(model, original, {
          ...base,
          solve: vi.fn<DiagnosticSolve>().mockRejectedValue(new Error('timeout')),
        })
      ).status,
    ).toBe('unavailable')
    expect(
      (
        await runNetworkDiagnostics(model, original, {
          ...base,
          solve: vi.fn<DiagnosticSolve>().mockResolvedValue({
            ...LPResponseSchema.parse(fixtureValue(responses[0]).response),
            request_id: 'old',
          }),
        })
      ).status,
    ).toBe('unavailable')
    let current = true
    expect(
      (
        await runNetworkDiagnostics(model, original, {
          ...base,
          /**
           * Read the fixture's mutable generation flag.
           * @returns Whether the simulated generation is still current.
           */
          isCurrent: () => current,
          /**
           * Expire the diagnostic generation while returning solver evidence.
           * @returns A promise resolving to recorded evidence after marking the generation stale.
           */
          solve: () => {
            current = false
            return new Promise<LPResponse>(resolve =>
              resolve(LPResponseSchema.parse(fixtureValue(responses[0]).response)),
            )
          },
        })
      ).status,
    ).toBe('stale')
    expect(original.status).toBe('infeasible')
    expect(original.solution).toBeNull()
  })
  it('reports unknown gain rather than calling every binding row a beneficial expansion', () => {
    const model = fixture(),
      response = LPResponseSchema.parse(responses[0].response)
    const limits = explainActiveLimits(model, response)
    expect(limits.some(limit => limit.atLimit)).toBe(true)
    for (const limit of limits) expect(limit.benefit).toBe('unknown')
    expect(explainActiveLimits(model, LPResponseSchema.parse(responses[0].original))).toEqual([])
  })
  it('keeps machine, flow and capacity bounds in their original units', () => {
    const input = compilerFixture()
    input.configuration!.machines.r = { installed: null, operatingUpper: 3 }
    input.recipes.r.inputs.push({ portId: 'service', category: 'item', id: 'service', amount: 2 })
    input.configuration!.ports[portKey('r', 'service')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 5 },
    }
    const model = compileNetwork(input)
    const response = LPResponseSchema.parse(responses[0].response)
    const evidence = response.solution!.feasibility
    const capacityId = model.request.inequalities.row_ids[0]
    evidence.row_residuals = [
      { ...evidence.row_residuals[0], row_id: capacityId, kind: 'inequality', slack: 0 },
    ]
    evidence.bound_slacks = [
      { ...fixtureValue(evidence.bound_slacks[0]), variable_id: 'operation:r', upper_slack: 0.5 },
      {
        ...fixtureValue(evidence.bound_slacks[0]),
        variable_id: `source:${portKey('s', 's')}`,
        upper_slack: 7.5,
      },
    ]
    const limits = explainActiveLimits(model, response)
    expect(limits.find(item => item.id === capacityId)).toMatchObject({
      kind: 'capacity',
      resourceId: 'item:service',
      unitLabel: '个',
      atLimit: true,
    })
    const machine = limits.find(item => item.kind === 'operation')!
    expect(machine).toMatchObject({ slack: 0.5, atLimit: false, benefit: 'unknown' })
    expect(machine.resourceId).toBeUndefined()
    expect(limits.find(item => item.kind === 'source')).toMatchObject({
      resourceId: 'item:ore',
      unitLabel: '个/s',
      slack: 7.5,
    })
  })

  it('uses the first request origin and keeps the order of reported bounds', () => {
    const model = fixture()
    const response = LPResponseSchema.parse(fixtureValue(responses[0]).response)
    if (!response.solution) throw new Error('Expected a solved diagnostic fixture')
    const evidence = response.solution.feasibility
    const sample = fixtureValue(evidence.bound_slacks[0])
    model.request.variables = ['first', 'second', 'first', 'no-origin'].map(id => ({
      id,
      lower: 0,
      upper: 1,
    }))
    model.provenance.variables = ['first-node', 'second-node', 'duplicate-node'].map(nodeId => ({
      kind: 'operation',
      nodeId,
      portKeys: [],
    }))
    evidence.row_residuals = []
    evidence.bound_slacks = [
      { ...sample, variable_id: 'second', upper_slack: 1 },
      { ...sample, variable_id: 'absent', upper_slack: 1 },
      { ...sample, variable_id: 'no-origin', upper_slack: 1 },
      { ...sample, variable_id: 'first', upper_slack: null },
      { ...sample, variable_id: 'first', upper_slack: 0 },
      { ...sample, variable_id: 'second', upper_slack: 2 },
    ]
    expect(
      explainActiveLimits(model, response).map(({ id, nodeIds, slack }) => ({
        id,
        nodeIds,
        slack,
      })),
    ).toEqual([
      { id: 'second', nodeIds: ['second-node'], slack: 1 },
      { id: 'first', nodeIds: ['first-node'], slack: 0 },
      { id: 'second', nodeIds: ['second-node'], slack: 2 },
    ])
  })

  it('uses model order for labels and locations before and after indexing', () => {
    const model = fixture()
    const response = LPResponseSchema.parse(fixtureValue(responses[0]).response)
    if (!response.solution) throw new Error('Expected a solved diagnostic fixture')
    const evidence = response.solution.feasibility
    const port = fixtureValue(model.ports[0])
    const net = fixtureValue(model.nets[0])
    model.nets = [
      { ...net, id: 'known', resourceId: 'first-network' },
      { ...net, id: 'known', resourceId: 'duplicate-network' },
    ]
    model.ports = [
      { ...port, key: 'a', nodeId: 'first', netId: 'known', resourceId: 'first-port' },
      { ...port, key: 'b', nodeId: 'second', netId: 'known', unit: [] },
      { ...port, key: 'a', nodeId: 'third', netId: 'other' },
      { ...port, key: 'b', nodeId: 'first', netId: 'other' },
    ]
    const variable = fixtureValue(model.request.variables[0])
    const portKeys = ['b', 'a', 'b', 'missing']
    const ids = ['scan', 'indexed', 'fallback']
    model.request.variables = ids.map(id => ({ ...variable, id }))
    model.provenance.variables = ids.map(id => ({
      kind: 'source',
      nodeId: 'second',
      netId: id === 'fallback' ? 'missing' : 'known',
      portKeys,
    }))
    const bound = fixtureValue(evidence.bound_slacks[0])
    evidence.row_residuals = []
    evidence.bound_slacks = ids.map(variable_id => ({ ...bound, variable_id, upper_slack: 0 }))

    const [scan, indexed, fallback] = explainActiveLimits(model, response)
    expect(scan).toMatchObject({
      nodeIds: ['second', 'first', 'third'],
      portKeys,
      resourceId: 'first-network',
      unitLabel: '个/s',
    })
    expect(indexed).toEqual({ ...scan, id: 'indexed' })
    expect(fallback).toEqual({ ...scan, id: 'fallback', resourceId: 'first-port' })
  })
})
