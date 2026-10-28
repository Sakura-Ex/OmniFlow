import { describe, expect, it } from 'vitest'
import type { LPResponse } from '@/common/types/lp'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { compileNetwork, type CompiledNetwork } from './networkCompiler'
import { mapCalculationResult } from './calculationResult'
import { computeCapexList } from './capEx'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { portKey } from '@/common/utils/portAddress'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import solverResponses from '../../../fixtures/compiler/installation-responses.json'
import { LPResponseSchema } from '@/common/types/lp'
import { buildStartupChecklist } from './installation'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'

/**
 * Build consistent conservation and bound evidence for a known fixture vector.
 * @param model - Compiled mathematical model.
 * @param values - Exact fixture vector.
 * @returns Verified feasible response without claiming completed optimization.
 */
function response(model: CompiledNetwork, values: number[]): LPResponse {
  return { status: 'limit_reached', solution: { variable_ids: model.request.variables.map(variable => variable.id), values, feasibility: { passed: true, absolute_tolerance: 1e-7, relative_tolerance: 1e-9, max_violation: 0,
    bound_slacks: model.request.variables.map((variable, index) => ({ variable_id: variable.id, value: values[index], lower_slack: values[index], upper_slack: variable.upper === null ? null : variable.upper - values[index], tolerance: 1e-7, violation: 0, passed: true })),
    row_residuals: model.request.equalities.row_ids.map((row_id, index) => ({ row_id, kind: 'equality', rhs: model.request.equalities.rhs[index], activity: model.request.equalities.rhs[index], residual: 0, slack: null, tolerance: 1e-7, violation: 0, passed: true })),
  } }, diagnostics: [] } as unknown as LPResponse
}

describe('installation, operation and startup', () => {
  it.each<[string, string, string]>([['a', 'b', 'c'], ['z', 'x', 'y']])('matches independent graph closure after renaming %s/%s/%s and reversing enumeration', (...ids) => {
    for (let mask = 0; mask < 512; mask++) {
      const links = ids.flatMap((a, i) => ids.flatMap((b, j) => mask & (1 << (i * 3 + j)) ? [[a, b]] : []))
      const reach = ids.map(a => ids.map(b => links.some(([s, t]) => s === a && t === b)))
      for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) reach[i]![j] ||= reach[i]![k]! && reach[k]![j]!
      const expected: string[][] = []
      for (let i = 0; i < 3; i++) if (reach[i]![i] && !expected.flat().includes(ids[i]!)) expected.push(ids.filter((_, j) => reach[i]![j] && reach[j]![i]))
      for (const ordered of [ids, [...ids].reverse()]) {
        const model = {
          environment: DEFAULT_UNIT_SNAPSHOT, recipes: {},
          provenance: { variables: ordered.map(nodeId => ({ kind: 'operation', nodeId })) },
          nets: links.map((_, i) => ({ id: String(i), semantics: 'flow' })),
          ports: links.flatMap(([source, target], i) => [
            { nodeId: source, netId: String(i), coefficient: 1, direction: 'output' },
            { nodeId: target, netId: String(i), coefficient: 1, direction: 'input' },
          ]),
        } as unknown as CompiledNetwork
        const canonical = (components: string[][]) => components.map(members => [...members].sort()).sort((a, b) => (a[0] ?? '') < (b[0] ?? '') ? -1 : (a[0] ?? '') > (b[0] ?? '') ? 1 : 0)
        expect(buildStartupChecklist(model, Object.fromEntries(ids.map(id => [id, { operating_equivalent: 1 }])), {}).cycles, `graph ${mask}`).toEqual(canonical(expected))
        // With the third node idle, only direct self-loops or the two opposite
        // edges can form a cycle; paths through that idle node are excluded.
        const has = (source: string, target: string) => links.some(([s, t]) => s === source && t === target)
        const activePair = has(ids[0], ids[1]) && has(ids[1], ids[0])
          ? [[ids[0], ids[1]]] : ids.slice(0, 2).filter(id => has(id, id)).map(id => [id])
        expect(buildStartupChecklist(model, Object.fromEntries(ids.map((id, i) => [id, { operating_equivalent: i === 2 ? 0 : 1, planned_installed: 1 }])), {}).cycles).toEqual(canonical(activePair))
        expect(buildStartupChecklist(model, Object.fromEntries(ids.map(id => [id, { operating_equivalent: 0, planned_installed: 1 }])), {}).cycles).toEqual([])
      }
    }
  })
  it.each(installationInputs(compilerFixture))('projects actual solver evidence for $id', ({ id, input }) => {
    const model = compileNetwork(input)
    const solved = LPResponseSchema.parse(solverResponses.find(item => item.id === id)!.response)
    expect(solved.compiler_fingerprint).toBe(model.fingerprint)
    expect(solved.solution!.feasibility.passed).toBe(true)
    const result = mapCalculationResult(model, solved)
    if (id.startsWith('T14')) {
      expect(result.node_results!.r).toMatchObject({ operating_equivalent: 1.2, recommended_installed: 2, planned_installed: 2, utilization: 0.6 })
      expect(result.bom).toEqual({ 'item:catalyst': 2 })
    } else if (id.startsWith('T24')) {
      expect(result.node_results!.r.operating_equivalent).toBe(0)
      expect(result.bom).toEqual(id.includes('-fixed-') ? { 'item:catalyst': 3 } : {})
    } else {
      expect(result.node_results!.r).toMatchObject({ operating_equivalent: 60, fixed_installed: 100, utilization: 0.6 })
      expect(solved.solution!.feasibility.bound_slacks[0].upper_slack).toBe(40)
      expect(result.system_spills).toEqual({})
    }
  })
  it('T14 uses 1.2 operation, two installed, 60% utilization and two catalysts', () => {
    const input = compilerFixture()
    input.recipes.r.inputs.push({ category: 'item', id: 'catalyst', portId: 'seed', amount: 1, consumable: false })
    input.configuration!.machines.r = { installed: null, existing: 1, operatingUpper: null }
    const model = compileNetwork(input), result = mapCalculationResult(model, response(model, [1.2, 1.2, 1.2]))
    expect(result.node_results!.r).toMatchObject({ operating_equivalent: 1.2, recommended_installed: 2, planned_installed: 2, existing_installed: 1, additional_installed: 1, utilization: 0.6 })
    expect(result.bom).toEqual({ 'item:catalyst': 2 })
    expect(result.startup!.catalysts[0].canonicalAmount).toBe(2)
    expect(result.node_results!.r.port_throughputs!.out).toBe(1.2)
  })
  it('T24 excludes idle automatic occupancy but charges fixed installed occupancy', () => {
    const input = compilerFixture()
    input.recipes.r.inputs.push({ category: 'item', id: 'catalyst', portId: 'seed', amount: 1, probability: 0 })
    let model = compileNetwork(input)
    expect(mapCalculationResult(model, response(model, [0, 0, 0])).bom).toEqual({})
    input.configuration!.machines.r = { installed: 3, operatingUpper: null }
    model = compileNetwork(input)
    expect(mapCalculationResult(model, response(model, [0, 0, 0])).bom).toEqual({ 'item:catalyst': 3 })
  })
  it('T19 rejects automatic fixed loads and explicit automatic override clears legacy limit', () => {
    const input = compilerFixture()
    input.recipes.r.mode = 'limit'; input.recipes.r.manual_machines = 3
    input.configuration!.machines.r = { installed: null, operatingUpper: null }
    expect(compileNetwork(input).request.variables[0].upper).toBeNull()
    input.recipes.r.inputs[0].scaling = 'per_installed_machine'
    expect(() => compileNetwork(input)).toThrow('Fixed installation required')
  })
  it('T12 identifies an active self-reproducing cycle and declared preheat without claiming startup', () => {
    const input = compilerFixture()
    input.nodes = input.nodes.filter(node => node.id === 'r')
    input.edges = [{ id: 'cycle', source: 'r', target: 'r', sourceHandle: 'out', targetHandle: 'in' }]
    input.recipes.r.outputs[0] = { ...input.recipes.r.outputs[0], id: 'ore', amount: 2 }
    input.recipes.r.metadata.startup_requirement = 'Seed ore and preheat'
    input.configuration!.ports = { [portKey('r', 'out')]: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' }, boundary: { kind: 'spill', capacity: null } } }
    const model = compileNetwork(input), result = mapCalculationResult(model, response(model, [1, 1]))
    expect(result.startup).toMatchObject({ status: 'needs_confirmation', cycles: [['r']], preheat: [{ nodeId: 'r', requirement: 'Seed ore and preheat' }] })
  })
  it('counts explicit global occupancy once and retains final per-slot amounts', () => {
    const input = compilerFixture()
    input.recipes.r.inputs = [{ category: 'item', id: 'shared', portId: 'global', amount: 3, consumable: false, occupancy_basis: 'global' }]
    const payload = runModifierPipeline(input.recipes.r)
    expect(computeCapexList({ a: payload, b: payload }, { a: { planned_installed: 2 }, b: { planned_installed: 5 } })).toEqual({ 'item:shared': 3 })
  })
  it('projects each startup declaration in canonical units while retaining per-node startup and global BOM semantics', () => {
    const input = compilerFixture()
    input.environment = structuredClone(DEFAULT_UNIT_SNAPSHOT)
    input.recipes.r.inputs.push(
      { category: 'item', id: 'catalyst', portId: 'kg', amount: 2, consumable: false, unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
      { category: 'item', id: 'catalyst', portId: 'grams', amount: 3, consumable: false, occupancy_basis: 'global', unit: [{ baseUnitId: 'g', exponent: 1 }] },
    )
    input.recipes.active = structuredClone(input.recipes.r)
    input.recipes.idle = structuredClone(input.recipes.r)
    input.nodes.push(...['active', 'idle'].map(id => ({ id, type: 'recipeNode' as const, position: { x: 0, y: 0 }, data: {} })))
    input.edges.push(...['active', 'idle'].flatMap(id => [
      { id: `${id}-supply`, source: 's', sourceHandle: 's', target: id, targetHandle: 'in' },
      { id: `${id}-delivery`, source: id, sourceHandle: 'out', target: 't', targetHandle: 't' },
    ]))
    const model = compileNetwork(input)
    const results = { r: { operating_equivalent: 1.2, planned_installed: 2 }, active: { operating_equivalent: 1, planned_installed: 1 }, idle: { operating_equivalent: 0, planned_installed: 3 } }
    const bom = computeCapexList(model.recipes, results, model.environment)
    const checklist = buildStartupChecklist(model, results, model.recipeDefinitions)
    expect(checklist.catalysts).toHaveLength(4)
    expect(checklist.catalysts).toEqual(expect.arrayContaining([
      { nodeId: 'r', resourceId: 'item:catalyst', canonicalAmount: 4000 },
      { nodeId: 'r', resourceId: 'item:catalyst', canonicalAmount: 3 },
      { nodeId: 'active', resourceId: 'item:catalyst', canonicalAmount: 2000 },
      { nodeId: 'active', resourceId: 'item:catalyst', canonicalAmount: 3 },
    ]))
    // Fixed idle installations still contribute to BOM; startup is only for active nodes.
    expect(bom).toEqual({ 'item:catalyst': 12003 })
    expect(computeCapexList(model.recipes, results, model.environment)).toEqual(bom)
  })
  it('uses the captured unit scale and does not apply parallel slot scaling twice', () => {
    const input = compilerFixture()
    input.environment = structuredClone(DEFAULT_UNIT_SNAPSHOT)
    input.environment.prefixes.find(prefix => prefix.id === 'k')!.scale = 250
    Object.assign(input.recipes.r, { system: 'gregtech', recipe_type_id: 'gt_electric', recipe_type_parameters: { eu_per_tick: 32 }, metadata: {}, recipe_type_configuration: { energyHatches: [{ tier: 'HV', amps: 1 }] },
      active_modifiers: [{ instance_id: 'parallel', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } }] })
    input.recipes.r.inputs.push(
      { category: 'item', id: 'tool', portId: 'tool', amount: 2, consumable: false, scaling: 'per_parallel_slot', unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
      { category: 'item', id: 'chassis', portId: 'chassis', amount: 1, consumable: false, scaling: 'per_installed_machine' },
    )
    input.configuration!.ports[portKey('r', 'utility-gt_energy')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' }, boundary: { kind: 'source', capacity: null } }
    const model = compileNetwork(input), results = { r: { operating_equivalent: 1, planned_installed: 3 } }
    expect(model.recipes.r.actual_parallel).toBe(4)
    expect(model.recipes.r.bom_occupancy.map(entry => entry.amount)).toEqual([8, 1])
    expect(buildStartupChecklist(model, results, model.recipeDefinitions).catalysts).toEqual([
      { nodeId: 'r', resourceId: 'item:tool', canonicalAmount: 6000 },
      { nodeId: 'r', resourceId: 'item:chassis', canonicalAmount: 3 },
    ])
    expect(computeCapexList(model.recipes, results, model.environment)).toEqual({ 'item:tool': 6000, 'item:chassis': 3 })
  })
})
