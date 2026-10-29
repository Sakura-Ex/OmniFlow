import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { configureEndpointPorts } from './endpointConfiguration'
import { graphPorts } from './graphPorts'
import { recirculationFixture } from '../../../fixtures/compiler/numericalCases'
import numericalModels from '../../../fixtures/compiler/numerical-models.json'
import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { compilerFixture, compilerCases } from '../../../fixtures/compiler/cases'
import fixtures from '../../../fixtures/compiler/models.json'
import { describe, expect, it, vi } from 'vitest'
import * as pipeline from '@/features/modifier/modifier.pipeline'
import { compileNetwork } from './networkCompiler'
import { remapNetworkConfiguration, NetworkConfigurationSchema } from './networkConfig'
import { portKey } from '@/common/utils/portAddress'

import { recipeInputSupply } from '../../../fixtures/compiler/inputSupplyCases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { UnitSystem } from '@/common/units/UnitSystem'
import { inspectNetworkTopology } from './networkTopology'

describe('strict final-port network compiler', () => {
  it('retains persisted integer configuration range while rejecting fractions', () => {
    const large = Number.MAX_SAFE_INTEGER + 1
    const configuration = { version: 1, ports: {}, machines: { machine: { installed: large, existing: large, operatingUpper: null } }, minimizeMachines: { priority: large, weight: 1, scale: 1 } }
    expect(NetworkConfigurationSchema.parse(configuration)).toEqual(configuration)
    expect(NetworkConfigurationSchema.safeParse({ ...configuration, machines: { machine: { installed: 1.5, operatingUpper: null } } }).success).toBe(false)
    expect(NetworkConfigurationSchema.safeParse({ ...configuration, minimizeMachines: { priority: 1.5, weight: 1, scale: 1 } }).success).toBe(false)
  })

  it('rejects a recipe node whose authoritative recipe is missing', () => {
    const input = compilerFixture()
    expect(() => compileNetwork(input)).not.toThrow()
    input.nodes.push({ id: 'unfinished', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} })
    expect(() => compileNetwork(input)).toThrow()
  })

  it.each([
    { type: 'sourceNode' as const, data: {} },
    { type: 'targetNode' as const, data: {} },
    { type: 'sourceNode' as const, data: { ports: [] } },
    { type: 'targetNode' as const, data: { ports: [] } },
  ])('rejects a $type endpoint with $data', ({ type, data }) => {
    const input = compilerFixture()
    expect(() => compileNetwork(input)).not.toThrow()
    input.nodes.push({ id: 'unfinished', type, position: { x: 0, y: 0 }, data })
    expect(() => compileNetwork(input)).toThrow('Endpoint unfinished has no ports')
  })

  it('requires installed GT power capacity independently of external energy supply', () => {
    const input = compilerFixture()
    Object.assign(fixtureValue(input.recipes.r), {
      system: 'gregtech', recipe_type_id: 'gt_electric', recipe_type_parameters: { eu_per_tick: 32 },
      recipe_type_configuration: { energyHatches: [] },
    })
    input.configuration!.ports[portKey('r', 'utility-gt_energy')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' }, boundary: { kind: 'source', capacity: null } }
    const powered = structuredClone(input)
    fixtureValue(powered.recipes.r).recipe_type_configuration = { energyHatches: [{ tier: 'LV', amps: 1 }] }
    expect(() => compileNetwork(powered)).not.toThrow()
    expect(() => compileNetwork(input)).toThrow()
  })

  it.each([1, 5, 20])('keeps capacity quantity independent of cycle duration and time-base conversion (%s seconds)', duration => {
    const input = compilerFixture()
    input.recipes.r.duration_seconds = duration
    input.recipes.r.inputs.push({ portId: 'service', category: 'fluid', id: 'service', amount: 2000, unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }], time_base: 'rate_per_tick', consumable: false })
    input.configuration!.ports[portKey('r', 'service')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'capacity', available: 5 } }
    const model = compileNetwork(input)
    const port = model.ports.find(item => item.portId === 'service')!
    expect(port.coefficient).toBe(2)
    expect(new UnitSystem(model.environment).expression(port.unit).toString()).toBe('L')
    expect(model.request.inequalities.entries).toContainEqual({ row: 0, col: 0, value: 2 })
    expect(model.request.inequalities.rhs).toEqual([5])
    expect(model.recipes.r.bom_occupancy).toEqual([])
    expect(model.ports.find(item => item.portId === 'in')!.coefficient).toBeCloseTo(1 / duration)
    expect(inspectNetworkTopology({ ...input, environment: model.environment, configuration: input.configuration! }).issues).toEqual([])
  })

  it('keeps capacity load unchanged when only a time modifier accelerates production', () => {
    const input = compilerFixture()
    input.recipes.r.inputs.push({ portId: 'service', category: 'item', id: 'service', amount: 2 })
    input.configuration!.ports[portKey('r', 'service')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'capacity', available: 5 } }
    input.recipes.r.active_modifiers = [{ instance_id: 'speed', definition_id: 'time_multiplier', uiState: { multiplier: 0.25 } }]
    const model = compileNetwork(input)
    expect(model.ports.find(item => item.portId === 'service')!.coefficient).toBe(2)
    expect(model.ports.find(item => item.portId === 'in')!.coefficient).toBe(4)
    input.recipes.r.inputs.at(-1)!.probability = 0.5
    expect(() => compileNetwork(input)).toThrow('deterministic amounts')
  })
  it('keeps recipe consumption and explicit input supply as separate conserved variables without a wire', () => {
    const input = recipeInputSupply(compilerFixture, 2.5)
    const model = compileNetwork(input)
    expect(input.nodes.some(node => node.type === 'sourceNode')).toBe(false)
    expect(input.edges.some(edge => edge.targetHandle === 'in')).toBe(false)
    const port = model.ports.find(item => item.key === portKey('r', 'in'))!
    const source = model.provenance.variables.findIndex(origin => origin.kind === 'source')
    expect(port.variable).toBe(0)
    expect(port.coefficient).toBe(1)
    expect(source).toBe(1)
    expect(model.request.variables[source].upper).toBe(2.5)
    expect(model.provenance.variables[source]).toMatchObject({ nodeId: 'r', netId: port.netId, portKeys: [port.key] })
    const rowId = Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === port.netId)![0]
    const row = model.request.equalities.row_ids.indexOf(rowId)
    expect(model.request.equalities.entries.filter(entry => entry.row === row)).toEqual([{ row, col: 0, value: -1 }, { row, col: source, value: 1 }])
    delete input.configuration!.ports[portKey('r', 'in')]
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
  })
  it('does not extend input supply assumptions to other same-resource ports or illegal node roles', () => {
    const input = recipeInputSupply(compilerFixture, null)
    input.recipes.r.inputs.push({ portId: 'other', category: 'item', id: 'ore', amount: 1 })
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    const target = compilerFixture()
    target.configuration!.ports[portKey('t', 't')].boundary = { kind: 'source', capacity: null }
    expect(() => compileNetwork(target)).toThrow('Source requires an output port or a recipe flow input')
    const splitter = splitterFixture()
    splitter.configuration!.ports[portKey('f', 'in')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' }, boundary: { kind: 'source', capacity: null } }
    expect(() => compileNetwork(splitter)).toThrow('Splitter allocation ports')
    for (const semantics of [{ kind: 'capacity' as const, available: 2 }, { kind: 'state' as const, actual: 1 }]) {
      const nonflow = recipeInputSupply(compilerFixture, null)
      nonflow.configuration!.ports[portKey('r', 'in')].semantics = semantics
      expect(() => compileNetwork(nonflow)).toThrow(semantics.kind === 'capacity' ? 'Capacity pools use fixed available capacity' : 'State ports cannot have flow boundaries')
    }
  })
  it('evaluates each recipe pipeline exactly once for ports, topology and coefficients', () => {
    const spy = vi.spyOn(pipeline, 'runModifierPipeline')
    try {
      compileNetwork(compilerFixture())
      expect(spy).toHaveBeenCalledTimes(1)
    } finally { spy.mockRestore() }
  })
  it('validates persistent addresses and isolates copied ratio groups', () => {
    const input = compilerFixture(), configuration = input.configuration!
    expect(NetworkConfigurationSchema.safeParse({ ...configuration, ports: { bad: {} } }).success).toBe(false)
    const first = configuration.ports[portKey('t', 't')]
    first.boundary = { kind: 'delivery', mode: 'maximize', amount: 0, capacity: null, objective: { priority: 0, weight: 1, scale: 1, ratioGroup: 'shared', ratio: 1 } }
    configuration.ports[portKey('u', 'u')] = structuredClone(first)
    expect(() => remapNetworkConfiguration(configuration, {}, { [portKey('t', 't')]: portKey('copy-t', 't') })).toThrow('Copy all fixed-ratio')
    const copied = remapNetworkConfiguration(configuration, {}, { [portKey('t', 't')]: portKey('copy-t', 't'), [portKey('u', 'u')]: portKey('copy-u', 'u') })
    const boundary = copied.ports[portKey('copy-t', 't')].boundary!
    expect(boundary.kind === 'delivery' && boundary.objective!.ratioGroup).not.toBe('shared')
    expect(Object.keys(copied.ports)).toHaveLength(2)
  })
  it('keeps real solver fixtures identical to current TypeScript compilation', () => {
    expect(compilerCases()).toEqual(fixtures)
  })
  it('creates sparse conservation rows and gross provenance with explicit boundaries', () => {
    const result = compileNetwork(compilerFixture())
    expect(result.request.variables.map(variable => variable.id.split(':')[0])).toEqual(['operation', 'source', 'delivery'])
    expect(result.request.equalities.rhs).toEqual([0, 0])
    expect(result.ports).toHaveLength(4)
    expect(result.provenance.variables).toHaveLength(3)
    expect(result.request.objectives.map(layer => layer.priority)).toEqual([0, 10])
  })
  it('rejects missing input supply and leaves closed coproduct rows intact', () => {
    const input = compilerFixture()
    input.nodes = input.nodes.filter(node => node.id !== 's')
    input.edges = input.edges.filter(edge => edge.source !== 's')
    delete input.configuration!.ports[portKey('s', 's')]
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    const closed = compilerFixture()
    closed.recipes.r.outputs.push({ portId: 'waste', category: 'item', id: 'waste', amount: 2 })
    expect(compileNetwork(closed).request.equalities.row_ids).toHaveLength(3)
  })
  it('has deterministic nets and fingerprints independent of graph ordering and request IDs', () => {
    const input = compilerFixture(), first = compileNetwork(input)
    input.nodes.reverse(); input.edges.reverse(); input.requestId = 'other'
    expect(compileNetwork(input).fingerprint).toBe(first.fingerprint)
  })
  it('requires explicit endpoint assumptions and rejects stale configuration', () => {
    const input = compilerFixture()
    delete input.configuration!.ports[portKey('s', 's')]
    expect(() => compileNetwork(input)).toThrow('Endpoint requires explicit')
    input.configuration!.ports[portKey('missing', 'stale')] = { scopeId: 'a', busId: 'b', semantics: { kind: 'flow' } }
    expect(() => compileNetwork(input)).toThrow('missing port')
  })
  it('isolates same-resource ports until explicitly connected and globals by scope/bus', () => {
    const input = compilerFixture()
    input.recipes.r.inputs.push({ portId: 'coolant', category: 'item', id: 'ore', amount: 1 })
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    input.recipes.r.inputs[1].routing_mode = 'global'
    input.recipes.r.inputs[0].routing_mode = 'global'
    fixtureValue(endpointNode(input.nodes[1]).data.ports[0]).routing_mode = 'global'
    input.edges.shift()
    expect(compileNetwork(input).nets.filter(net => net.resourceId === 'item:ore')).toHaveLength(1)
    input.configuration!.ports[portKey('r', 'coolant')] = { scopeId: 'other', busId: 'default', semantics: { kind: 'flow' } }
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
  })
  it('compiles fixed installation load as a constant and rejects automatic installation', () => {
    const input = compilerFixture()
    input.recipes.r.inputs[0].scaling = 'per_installed_machine'
    expect(() => compileNetwork(input)).toThrow('Fixed installation required')
    input.configuration!.machines.r = { installed: 3, operatingUpper: null }
    expect(compileNetwork(input).request.equalities.rhs).toContain(3)
  })
  it('compiles capacity inequality, validates fixed state and maps copied config', () => {
    const input = compilerFixture()
    input.recipes.r.inputs.push({ portId: 'capacity', category: 'item', id: 'service', amount: 2 })
    input.configuration!.ports[portKey('r', 'capacity')] = { scopeId: 'document', busId: 'default', semantics: { kind: 'capacity', available: 5 } }
    expect(compileNetwork(input).request.inequalities.rhs).toEqual([5])
    input.configuration!.ports[portKey('r', 'capacity')].semantics = { kind: 'state', actual: 1, minimum: 2 }
    expect(() => compileNetwork(input)).toThrow('Fixed state requirement failed')
    const copied = remapNetworkConfiguration(input.configuration!, {}, { [portKey('r', 'capacity')]: portKey('copy', 'new') })
    expect(copied.ports[portKey('copy', 'new')]).toBeDefined()
  })

  it.each([400, 500, 600])('accepts fixed state within inclusive limits without adding LP rows (actual=%s)', actual => {
    const input = compilerFixture(), baseline = compileNetwork(input)
    const key = portKey('r', 'temperature')
    input.recipes.r.inputs.push({ portId: 'temperature', category: 'item', id: 'temperature', amount: 500 })
    input.configuration!.ports[key] = { scopeId: 'document', busId: 'default', semantics: { kind: 'state', actual, minimum: 400, maximum: 600 } }
    const model = compileNetwork(input)
    expect(model.ports.find(port => port.key === key)).toMatchObject({ semantics: 'state', coefficient: 500 })
    expect(model.request.equalities).toEqual(baseline.request.equalities)
    expect(model.request.inequalities).toEqual(baseline.request.inequalities)
    expect(model.request.objectives).toEqual(baseline.request.objectives)
  })

  it.each([399, 601])('rejects fixed state outside its declared limits (actual=%s)', actual => {
    const input = compilerFixture(), key = portKey('r', 'temperature')
    input.recipes.r.inputs.push({ portId: 'temperature', category: 'item', id: 'temperature', amount: 500 })
    input.configuration!.ports[key] = { scopeId: 'document', busId: 'default', semantics: { kind: 'state', actual, minimum: 400, maximum: 600 } }
    expect(() => compileNetwork(input)).toThrow(`Fixed state requirement failed: ${key}`)
  })
})

it.each([false, true])('retains the shared-Net residual before sparse zero removal (reverse=%s)', reverse => {
  const input = recirculationFixture([1e16, 1])
  if (reverse) input.recipes.r!.inputs.reverse()
  const model = compileNetwork(input)
  const ore = model.ports.find(port => port.portId === 'return')!
  const rowId = Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === ore.netId)![0]
  const row = model.request.equalities.row_ids.indexOf(rowId)
  expect(model.request.equalities.entries).toContainEqual({ row, col: 0, value: -1 })
})

it('matches the maintained normal-scale recirculation solver request', () => {
  expect(compileNetwork(recirculationFixture()).request).toEqual(numericalModels[0]!.request)
})

it('removes exact shared-Net cancellation and retains the smallest subnormal coefficient', () => {
  for (const residual of [0, Number.MIN_VALUE]) {
    const input = recirculationFixture([1, residual])
    const model = compileNetwork(input)
    const ore = model.ports.find(port => port.portId === 'return')!
    const rowId = Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === ore.netId)![0]
    const row = model.request.equalities.row_ids.indexOf(rowId)
    const entry = model.request.equalities.entries.find(item => item.row === row && item.col === 0)
    if (residual === 0) expect(entry).toBeUndefined()
    else expect(entry?.value).toBe(-Number.MIN_VALUE)
  }
})

it('aggregates capacity availability with every installed-load contribution before rounding', () => {
  const input = recirculationFixture([1e16, 1])
  input.edges = input.edges.filter(edge => edge.id === 'delivery')
  input.nodes = input.nodes.filter(node => node.id !== 's')
  delete input.configuration!.ports[portKey('s', 's')]
  input.configuration!.machines.r = { installed: 1, operatingUpper: null }
  for (const port of [...input.recipes.r!.inputs, ...input.recipes.r!.outputs.filter(port => port.id === 'ore')]) {
    port.scaling = 'per_installed_machine'
    port.routing_mode = 'global'
    input.configuration!.ports[portKey('r', port.portId!)] = { scopeId: 'document', busId: 'ore-capacity', semantics: { kind: 'capacity', available: 1 } }
  }
  expect(compileNetwork(input).request.inequalities.rhs).toEqual([0])
})

it.each(['wired', 'global'] as const)('rejects ambiguous endpoint categories in direct %s compilation and retains namespace IDs', routing_mode => {
  const document = createBlankDocument()
  const nodes: typeof document.ui.nodes = [
    { id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { mode: 'limit', ports: [{ portId: 's', category: 'item', id: 'custom:ore', amount: 1, routing_mode, unit: [{ baseUnitId: 'item', exponent: 1 }] }] } },
    { id: 'target', type: 'targetNode', position: { x: 100, y: 0 }, data: { mode: 'demand', ports: [{ portId: 't', category: 'item', id: 'custom:ore', amount: 1, routing_mode, unit: [{ baseUnitId: 'item', exponent: 1 }] }] } },
  ]
  const edges = routing_mode === 'wired' ? [{ id: 'edge', source: 'source', sourceHandle: 's', target: 'target', targetHandle: 't' }] : []
  const configuration = nodes.reduce((config, node) => configureEndpointPorts(config, node, document.environment), document.networkConfiguration)
  const input = { nodes, edges, recipes: {}, environment: document.environment, configuration, requestId: 'identity', documentRevision: 0 }
  expect(graphPorts(nodes, {}).map(port => port.resourceId)).toEqual(['item:custom:ore', 'item:custom:ore'])
  expect(compileNetwork(input).nets).toHaveLength(1)
  const source = nodes[0]!
  if (source.type !== 'sourceNode') throw new Error('fixture')
  source.data.ports![0]!.category = 'item:custom'
  source.data.ports![0]!.id = 'ore'
  expect(() => graphPorts(nodes, {})).toThrow(/category/)
  expect(() => compileNetwork(input)).toThrow(/category/)
  source.data.ports![0]!.category = 'item_custom'
  if (routing_mode === 'wired') expect(() => compileNetwork(input)).toThrow('Incompatible resources')
  else expect(compileNetwork(input).nets.map(net => net.resourceId).sort()).toEqual(['item:custom:ore', 'item_custom:ore'])
})

it('retains node, port, resource and arithmetic cause for quantity conversion failure', () => {
  const input = recirculationFixture([Number.MIN_VALUE])
  input.recipes.r!.duration_seconds = 2
  let failure: unknown
  try { compileNetwork(input) } catch (error) { failure = error }
  expect(failure).toMatchObject({ message: expect.stringContaining(portKey('r', 'feed-0')),
    cause: { name: 'ResourceConversionError', portId: 'feed-0', resourceId: 'item:ore', cause: { message: 'Quantity division: underflow to zero' } },
  })
})

it('does not reclassify an unrelated pipeline failure', () => {
  const cause = new Error('unrelated plugin failure')
  const compile = vi.spyOn(pipeline, 'runModifierPipeline').mockImplementationOnce(() => { throw cause })
  let failure: unknown
  try { compileNetwork(compilerFixture()) } catch (error) { failure = error } finally { compile.mockRestore() }
  expect(failure).toBe(cause)
})
