import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { configureEndpointPorts } from './endpointConfiguration'
import { graphPorts } from './graphPorts'
import { recirculationFixture } from '../../../fixtures/compiler/numericalCases'
import numericalModels from '../../../fixtures/compiler/numerical-models.json'
import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode, splitterNode } from '../../../fixtures/graphNodes'
import { GraphNodeSchema } from '@/common/schemas/graphNode.schema'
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
    const configuration = {
      version: 1,
      ports: {},
      machines: { machine: { installed: large, existing: large, operatingUpper: null } },
      minimizeMachines: { priority: large, weight: 1, scale: 1 },
    }
    expect(NetworkConfigurationSchema.parse(configuration)).toEqual(configuration)
    expect(
      NetworkConfigurationSchema.safeParse({
        ...configuration,
        machines: { machine: { installed: 1.5, operatingUpper: null } },
      }).success,
    ).toBe(false)
    expect(
      NetworkConfigurationSchema.safeParse({
        ...configuration,
        minimizeMachines: { priority: 1.5, weight: 1, scale: 1 },
      }).success,
    ).toBe(false)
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
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      recipe_type_parameters: { eu_per_tick: 32 },
      recipe_type_configuration: { energyHatches: [] },
    })
    fixtureValue(input.configuration).ports[portKey('r', 'utility-gt_energy')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: null },
    }
    const powered = structuredClone(input)
    fixtureValue(powered.recipes.r).recipe_type_configuration = {
      energyHatches: [{ tier: 'LV', amps: 1 }],
    }
    expect(() => compileNetwork(powered)).not.toThrow()
    expect(() => compileNetwork(input)).toThrow()
  })

  it.each([1, 5, 20])(
    'keeps capacity quantity independent of cycle duration and time-base conversion (%s seconds)',
    duration => {
      const input = compilerFixture()
      fixtureValue(input.recipes.r).duration_seconds = duration
      fixtureValue(input.recipes.r).inputs.push({
        portId: 'service',
        category: 'fluid',
        id: 'service',
        amount: 2000,
        unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
        time_base: 'rate_per_tick',
        consumable: false,
      })
      fixtureValue(input.configuration).ports[portKey('r', 'service')] = {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'capacity', available: 5 },
      }
      const model = compileNetwork(input)
      const port = fixtureValue(model.ports.find(item => item.portId === 'service'))
      expect(port.coefficient).toBe(2)
      expect(new UnitSystem(model.environment).expression(port.unit).toString()).toBe('L')
      expect(model.request.inequalities.entries).toContainEqual({ row: 0, col: 0, value: 2 })
      expect(model.request.inequalities.rhs).toEqual([5])
      expect(fixtureValue(model.recipes.r).bom_occupancy).toEqual([])
      expect(fixtureValue(model.ports.find(item => item.portId === 'in')).coefficient).toBeCloseTo(
        1 / duration,
      )
      expect(
        inspectNetworkTopology({
          ...input,
          environment: model.environment,
          configuration: fixtureValue(input.configuration),
        }).issues,
      ).toEqual([])
    },
  )

  it('keeps capacity load unchanged when only a time modifier accelerates production', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs.push({
      portId: 'service',
      category: 'item',
      id: 'service',
      amount: 2,
    })
    fixtureValue(input.configuration).ports[portKey('r', 'service')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 5 },
    }
    fixtureValue(input.recipes.r).active_modifiers = [
      { instance_id: 'speed', definition_id: 'time_multiplier', uiState: { multiplier: 0.25 } },
    ]
    const model = compileNetwork(input)
    expect(fixtureValue(model.ports.find(item => item.portId === 'service')).coefficient).toBe(2)
    expect(fixtureValue(model.ports.find(item => item.portId === 'in')).coefficient).toBe(4)
    fixtureValue(fixtureValue(input.recipes.r).inputs.at(-1)).probability = 0.5
    expect(() => compileNetwork(input)).toThrow('deterministic amounts')
  })
  it('keeps recipe consumption and explicit input supply as separate conserved variables without a wire', () => {
    const input = recipeInputSupply(compilerFixture, 2.5)
    const model = compileNetwork(input)
    expect(input.nodes.some(node => node.type === 'sourceNode')).toBe(false)
    expect(input.edges.some(edge => edge.targetHandle === 'in')).toBe(false)
    const port = fixtureValue(model.ports.find(item => item.key === portKey('r', 'in')))
    const source = model.provenance.variables.findIndex(origin => origin.kind === 'source')
    expect(port.variable).toBe(0)
    expect(port.coefficient).toBe(1)
    expect(source).toBe(1)
    expect(fixtureValue(model.request.variables[source]).upper).toBe(2.5)
    expect(model.provenance.variables[source]).toMatchObject({
      nodeId: 'r',
      netId: port.netId,
      portKeys: [port.key],
    })
    const rowId = fixtureValue(
      Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === port.netId),
    )[0]
    const row = model.request.equalities.row_ids.indexOf(rowId)
    expect(model.request.equalities.entries.filter(entry => entry.row === row)).toEqual([
      { row, col: 0, value: -1 },
      { row, col: source, value: 1 },
    ])
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('r', 'in'))
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
  })
  it('does not extend input supply assumptions to other same-resource ports or illegal node roles', () => {
    const input = recipeInputSupply(compilerFixture, null)
    fixtureValue(input.recipes.r).inputs.push({
      portId: 'other',
      category: 'item',
      id: 'ore',
      amount: 1,
    })
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    const target = compilerFixture()
    fixtureValue(fixtureValue(target.configuration).ports[portKey('t', 't')]).boundary = {
      kind: 'source',
      capacity: null,
    }
    expect(() => compileNetwork(target)).toThrow(
      'Source requires an output port or a recipe flow input',
    )
    const splitter = splitterFixture()
    fixtureValue(splitter.configuration).ports[portKey('f', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: null },
    }
    expect(() => compileNetwork(splitter)).toThrow('Splitter allocation ports')
    for (const semantics of [
      { kind: 'capacity' as const, available: 2 },
      { kind: 'state' as const, actual: 1 },
    ]) {
      const nonflow = recipeInputSupply(compilerFixture, null)
      fixtureValue(fixtureValue(nonflow.configuration).ports[portKey('r', 'in')]).semantics =
        semantics
      expect(() => compileNetwork(nonflow)).toThrow(
        semantics.kind === 'capacity'
          ? 'Capacity pools use fixed available capacity'
          : 'State ports cannot have flow boundaries',
      )
    }
  })
  it('evaluates each recipe pipeline exactly once for ports, topology and coefficients', () => {
    const spy = vi.spyOn(pipeline, 'runModifierPipeline')
    try {
      compileNetwork(compilerFixture())
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
  it('validates persistent addresses and isolates copied ratio groups', () => {
    const input = compilerFixture(),
      configuration = fixtureValue(input.configuration)
    expect(
      NetworkConfigurationSchema.safeParse({ ...configuration, ports: { bad: {} } }).success,
    ).toBe(false)
    const first = fixtureValue(configuration.ports[portKey('t', 't')])
    first.boundary = {
      kind: 'delivery',
      mode: 'maximize',
      amount: 0,
      capacity: null,
      objective: { priority: 0, weight: 1, scale: 1, ratioGroup: 'shared', ratio: 1 },
    }
    configuration.ports[portKey('u', 'u')] = structuredClone(first)
    expect(() =>
      remapNetworkConfiguration(configuration, {}, { [portKey('t', 't')]: portKey('copy-t', 't') }),
    ).toThrow('Copy all fixed-ratio')
    const copied = remapNetworkConfiguration(
      configuration,
      {},
      { [portKey('t', 't')]: portKey('copy-t', 't'), [portKey('u', 'u')]: portKey('copy-u', 'u') },
    )
    const boundary = fixtureValue(fixtureValue(copied.ports[portKey('copy-t', 't')]).boundary)
    expect(boundary.kind === 'delivery' && fixtureValue(boundary.objective).ratioGroup).not.toBe(
      'shared',
    )
    expect(Object.keys(copied.ports)).toHaveLength(2)
  })
  it('keeps real solver fixtures identical to current TypeScript compilation', () => {
    expect(compilerCases()).toEqual(fixtures)
  })
  it('creates sparse conservation rows and gross provenance with explicit boundaries', () => {
    const result = compileNetwork(compilerFixture())
    expect(result.request.variables.map(variable => variable.id.split(':')[0])).toEqual([
      'operation',
      'source',
      'delivery',
    ])
    expect(result.request.equalities.rhs).toEqual([0, 0])
    expect(result.ports).toHaveLength(4)
    expect(result.provenance.variables).toHaveLength(3)
    expect(result.request.objectives.map(layer => layer.priority)).toEqual([0, 10])
  })
  it('rejects missing input supply and leaves closed coproduct rows intact', () => {
    const input = compilerFixture()
    input.nodes = input.nodes.filter(node => node.id !== 's')
    input.edges = input.edges.filter(edge => edge.source !== 's')
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('s', 's'))
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    const closed = compilerFixture()
    fixtureValue(closed.recipes.r).outputs.push({
      portId: 'waste',
      category: 'item',
      id: 'waste',
      amount: 2,
    })
    expect(compileNetwork(closed).request.equalities.row_ids).toHaveLength(3)
  })
  it('has deterministic nets and fingerprints independent of graph ordering and request IDs', () => {
    const input = compilerFixture(),
      first = compileNetwork(input)
    input.nodes.reverse()
    input.edges.reverse()
    input.requestId = 'other'
    expect(compileNetwork(input).fingerprint).toBe(first.fingerprint)
  })
  it('requires explicit endpoint assumptions and rejects stale configuration', () => {
    const input = compilerFixture()
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('s', 's'))
    expect(() => compileNetwork(input)).toThrow('Endpoint requires explicit')
    fixtureValue(input.configuration).ports[portKey('missing', 'stale')] = {
      scopeId: 'a',
      busId: 'b',
      semantics: { kind: 'flow' },
    }
    expect(() => compileNetwork(input)).toThrow('missing port')
  })
  it('isolates same-resource ports until explicitly connected and globals by scope/bus', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs.push({
      portId: 'coolant',
      category: 'item',
      id: 'ore',
      amount: 1,
    })
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
    fixtureValue(fixtureValue(input.recipes.r).inputs[1]).routing_mode = 'global'
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).routing_mode = 'global'
    fixtureValue(endpointNode(input.nodes[1]).data.ports[0]).routing_mode = 'global'
    input.edges.shift()
    expect(compileNetwork(input).nets.filter(net => net.resourceId === 'item:ore')).toHaveLength(1)
    fixtureValue(input.configuration).ports[portKey('r', 'coolant')] = {
      scopeId: 'other',
      busId: 'default',
      semantics: { kind: 'flow' },
    }
    expect(() => compileNetwork(input)).toThrow('Missing positive flow source')
  })
  it('compiles fixed installation load as a constant and rejects automatic installation', () => {
    const input = compilerFixture()
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).scaling = 'per_installed_machine'
    expect(() => compileNetwork(input)).toThrow('Fixed installation required')
    fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: null }
    expect(compileNetwork(input).request.equalities.rhs).toContain(3)
  })
  it('compiles capacity inequality, validates fixed state and maps copied config', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs.push({
      portId: 'capacity',
      category: 'item',
      id: 'service',
      amount: 2,
    })
    fixtureValue(input.configuration).ports[portKey('r', 'capacity')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 5 },
    }
    expect(compileNetwork(input).request.inequalities.rhs).toEqual([5])
    fixtureValue(fixtureValue(input.configuration).ports[portKey('r', 'capacity')]).semantics = {
      kind: 'state',
      actual: 1,
      minimum: 2,
    }
    expect(() => compileNetwork(input)).toThrow('Fixed state requirement failed')
    const copied = remapNetworkConfiguration(
      fixtureValue(input.configuration),
      {},
      { [portKey('r', 'capacity')]: portKey('copy', 'new') },
    )
    expect(copied.ports[portKey('copy', 'new')]).toBeDefined()
  })

  it.each([400, 500, 600])(
    'accepts fixed state within inclusive limits without adding LP rows (actual=%s)',
    actual => {
      const input = compilerFixture(),
        baseline = compileNetwork(input)
      const key = portKey('r', 'temperature')
      fixtureValue(input.recipes.r).inputs.push({
        portId: 'temperature',
        category: 'item',
        id: 'temperature',
        amount: 500,
      })
      fixtureValue(input.configuration).ports[key] = {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'state', actual, minimum: 400, maximum: 600 },
      }
      const model = compileNetwork(input)
      expect(model.ports.find(port => port.key === key)).toMatchObject({
        semantics: 'state',
        coefficient: 500,
      })
      expect(model.request.equalities).toEqual(baseline.request.equalities)
      expect(model.request.inequalities).toEqual(baseline.request.inequalities)
      expect(model.request.objectives).toEqual(baseline.request.objectives)
    },
  )

  it.each([399, 601])('rejects fixed state outside its declared limits (actual=%s)', actual => {
    const input = compilerFixture(),
      key = portKey('r', 'temperature')
    fixtureValue(input.recipes.r).inputs.push({
      portId: 'temperature',
      category: 'item',
      id: 'temperature',
      amount: 500,
    })
    fixtureValue(input.configuration).ports[key] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'state', actual, minimum: 400, maximum: 600 },
    }
    expect(() => compileNetwork(input)).toThrow(`Fixed state requirement failed: ${key}`)
  })
})

it.each([false, true])(
  'retains the shared-Net residual before sparse zero removal (reverse=%s)',
  reverse => {
    const input = recirculationFixture([1e16, 1])
    if (reverse) fixtureValue(input.recipes.r).inputs.reverse()
    const model = compileNetwork(input)
    const ore = fixtureValue(model.ports.find(port => port.portId === 'return'))
    const rowId = fixtureValue(
      Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === ore.netId),
    )[0]
    const row = model.request.equalities.row_ids.indexOf(rowId)
    expect(model.request.equalities.entries).toContainEqual({ row, col: 0, value: -1 })
  },
)

it('matches the maintained normal-scale recirculation solver request', () => {
  expect(compileNetwork(recirculationFixture()).request).toEqual(
    fixtureValue(numericalModels[0]).request,
  )
})

it('removes exact shared-Net cancellation and retains the smallest subnormal coefficient', () => {
  for (const residual of [0, Number.MIN_VALUE]) {
    const input = recirculationFixture([1, residual])
    const model = compileNetwork(input)
    const ore = fixtureValue(model.ports.find(port => port.portId === 'return'))
    const rowId = fixtureValue(
      Object.entries(model.provenance.rows).find(([, origin]) => origin.netId === ore.netId),
    )[0]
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
  Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('s', 's'))
  fixtureValue(input.configuration).machines.r = { installed: 1, operatingUpper: null }
  for (const port of [
    ...fixtureValue(input.recipes.r).inputs,
    ...fixtureValue(input.recipes.r).outputs.filter(port => port.id === 'ore'),
  ]) {
    port.scaling = 'per_installed_machine'
    port.routing_mode = 'global'
    fixtureValue(input.configuration).ports[portKey('r', fixtureValue(port.portId))] = {
      scopeId: 'document',
      busId: 'ore-capacity',
      semantics: { kind: 'capacity', available: 1 },
    }
  }
  expect(compileNetwork(input).request.inequalities.rhs).toEqual([0])
})

it.each(['wired', 'global'] as const)(
  'rejects ambiguous endpoint categories in direct %s compilation and retains namespace IDs',
  routing_mode => {
    const document = createBlankDocument()
    const nodes: typeof document.ui.nodes = [
      {
        id: 'source',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: {
          mode: 'limit',
          ports: [
            {
              portId: 's',
              category: 'item',
              id: 'custom:ore',
              amount: 1,
              routing_mode,
              unit: [{ baseUnitId: 'item', exponent: 1 }],
            },
          ],
        },
      },
      {
        id: 'target',
        type: 'targetNode',
        position: { x: 100, y: 0 },
        data: {
          mode: 'demand',
          ports: [
            {
              portId: 't',
              category: 'item',
              id: 'custom:ore',
              amount: 1,
              routing_mode,
              unit: [{ baseUnitId: 'item', exponent: 1 }],
            },
          ],
        },
      },
    ]
    const edges =
      routing_mode === 'wired'
        ? [{ id: 'edge', source: 'source', sourceHandle: 's', target: 'target', targetHandle: 't' }]
        : []
    const configuration = nodes.reduce(
      (config, node) => configureEndpointPorts(config, node, document.environment),
      document.networkConfiguration,
    )
    const input = {
      nodes,
      edges,
      recipes: {},
      environment: document.environment,
      configuration,
      requestId: 'identity',
      documentRevision: 0,
    }
    expect(graphPorts(nodes, {}).map(port => port.resourceId)).toEqual([
      'item:custom:ore',
      'item:custom:ore',
    ])
    expect(compileNetwork(input).nets).toHaveLength(1)
    const source = fixtureValue(nodes[0])
    if (source.type !== 'sourceNode') throw new Error('fixture')
    fixtureValue(fixtureValue(source.data.ports)[0]).category = 'item:custom'
    fixtureValue(fixtureValue(source.data.ports)[0]).id = 'ore'
    expect(() => graphPorts(nodes, {})).toThrow(/category/)
    expect(() => compileNetwork(input)).toThrow(/category/)
    fixtureValue(fixtureValue(source.data.ports)[0]).category = 'item_custom'
    if (routing_mode === 'wired')
      expect(() => compileNetwork(input)).toThrow('Incompatible resources')
    else
      expect(
        compileNetwork(input)
          .nets.map(net => net.resourceId)
          .sort(),
      ).toEqual(['item:custom:ore', 'item_custom:ore'])
  },
)

it('retains node, port, resource and arithmetic cause for quantity conversion failure', () => {
  const input = recirculationFixture([Number.MIN_VALUE])
  fixtureValue(input.recipes.r).duration_seconds = 2
  let failure: unknown
  try {
    compileNetwork(input)
  } catch (error) {
    failure = error
  }
  expect(failure).toBeInstanceOf(Error)
  if (!(failure instanceof Error)) throw new Error('Expected a compiler error')
  expect(failure.message).toContain(portKey('r', 'feed-0'))
  expect(failure.cause).toMatchObject({
    name: 'ResourceConversionError',
    portId: 'feed-0',
    resourceId: 'item:ore',
    cause: { message: 'Quantity division: underflow to zero' },
  })
})

describe('public compiler port quantity and policy boundaries', () => {
  it.each([undefined, null, 3])(
    'rejects endpoint installation scaling without treating it as a machine (installed=%s)',
    installed => {
      const input = compilerFixture()
      const source = endpointNode(fixtureValue(input.nodes.find(node => node.id === 's')))
      fixtureValue(source.data.ports[0]).scaling = 'per_installed_machine'
      // ResourceSchema permits this persisted declaration; endpoints never own machines.
      expect(GraphNodeSchema.safeParse(source).success).toBe(true)
      if (installed !== undefined)
        fixtureValue(input.configuration).machines.s = { installed, operatingUpper: null }
      const before = structuredClone(input)
      expect(() => compileNetwork(input)).toThrow(
        installed === 3
          ? 'Configuration references missing machine: s'
          : `Fixed installation required for fixed load: ${portKey('s', 's')}`,
      )
      expect(input).toEqual(before)
    },
  )

  it('accepts zero installed load without requiring fixed installation', () => {
    const input = compilerFixture()
    const source = endpointNode(fixtureValue(input.nodes.find(node => node.id === 's')))
    Object.assign(fixtureValue(source.data.ports[0]), {
      amount: 0,
      scaling: 'per_installed_machine',
    })
    const model = compileNetwork(input)
    expect(model.ports.find(port => port.key === portKey('s', 's'))).toMatchObject({
      constant: 0,
      coefficient: 1,
    })
    expect(
      model.request.variables.find(variable => variable.id === `source:${portKey('s', 's')}`),
    ).toMatchObject({ lower: 0, upper: 10 })
  })

  it.each([-1, NaN, Infinity])(
    'rejects an invalid endpoint quantity through direct compilation (%s)',
    amount => {
      const input = compilerFixture()
      fixtureValue(
        endpointNode(fixtureValue(input.nodes.find(node => node.id === 's'))).data.ports[0],
      ).amount = amount
      expect(() => compileNetwork(input)).toThrow()
    },
  )

  it('rejects a blank endpoint resource with its persistent address', () => {
    const input = compilerFixture()
    fixtureValue(
      endpointNode(fixtureValue(input.nodes.find(node => node.id === 's'))).data.ports[0],
    ).id = ' '
    expect(() => compileNetwork(input)).toThrow(`Invalid quantity/resource: ${portKey('s', 's')}`)
  })

  it.each(['node', 'recipe', 'endpoint', 'splitter'] as const)(
    'retains upstream duplicate %s rejection',
    kind => {
      const input = kind === 'splitter' ? splitterFixture() : compilerFixture()
      let message: string
      switch (kind) {
        case 'node':
          input.nodes.push(structuredClone(fixtureValue(input.nodes[0])))
          message = 'Duplicate node identity'
          break
        case 'recipe':
          fixtureValue(fixtureValue(input.recipes.r).outputs[0]).portId = 'in'
          message = 'Duplicate portId: in'
          break
        case 'endpoint': {
          const source = endpointNode(fixtureValue(input.nodes.find(node => node.id === 's')))
          source.data.ports.push(structuredClone(fixtureValue(source.data.ports[0])))
          message = 'Duplicate portId: s'
          break
        }
        case 'splitter':
          fixtureValue(
            splitterNode(fixtureValue(input.nodes.find(node => node.id === 'f'))).data.outputs[0],
          ).portId = 'in'
          message = 'Splitter port identities must be unique'
          break
      }
      expect(() => compileNetwork(input)).toThrow(message)
    },
  )

  it.each(['spill', 'forbid_spill'] as const)(
    'accepts splitter output %s while preserving allocation rows',
    kind => {
      const input = splitterFixture(),
        baseline = compileNetwork(input)
      const key = portKey('f', 'b')
      fixtureValue(input.configuration).ports[key] = {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' },
        boundary: kind === 'spill' ? { kind, capacity: 3 } : { kind },
      }
      const before = structuredClone(input),
        model = compileNetwork(input)
      expect(
        model.ports
          .filter(port => port.nodeId === 'f')
          .map(port => [port.portId, port.coefficient, port.variable]),
      ).toEqual([
        ['in', 1, 0],
        ['a', 0.4, 0],
        ['b', 0.6, 0],
      ])
      expect(model.request.equalities.entries.filter(entry => entry.col === 0)).toEqual(
        baseline.request.equalities.entries.filter(entry => entry.col === 0),
      )
      if (kind === 'spill') {
        expect(
          model.request.variables.find(variable => variable.id === `spill:${key}`),
        ).toMatchObject({ lower: 0, upper: 3 })
        expect(model.provenance.variables).toContainEqual(
          expect.objectContaining({ kind: 'spill', nodeId: 'f', portKeys: [key] }),
        )
      } else {
        expect(model.request.variables).toEqual(baseline.request.variables)
        expect(model.request.equalities).toEqual(baseline.request.equalities)
        expect(model.request.inequalities).toEqual(baseline.request.inequalities)
        expect(model.request.objectives).toEqual(baseline.request.objectives)
      }
      expect(input).toEqual(before)
    },
  )

  it.each([
    {
      portId: 'in',
      semantics: { kind: 'flow' as const },
      boundary: { kind: 'spill' as const, capacity: null },
    },
    {
      portId: 'a',
      semantics: { kind: 'flow' as const },
      boundary: { kind: 'source' as const, capacity: null },
    },
    {
      portId: 'a',
      semantics: { kind: 'flow' as const },
      boundary: { kind: 'delivery' as const, mode: 'exact' as const, amount: 1, capacity: null },
    },
    { portId: 'a', semantics: { kind: 'capacity' as const, available: 1 } },
    { portId: 'a', semantics: { kind: 'state' as const, actual: 1 } },
  ])(
    'rejects incompatible splitter policy at $portId ($semantics.kind)',
    ({ portId, semantics, ...policy }) => {
      const input = splitterFixture(),
        key = portKey('f', portId)
      fixtureValue(input.configuration).ports[key] = {
        scopeId: 'document',
        busId: 'default',
        semantics,
        ...policy,
      }
      expect(NetworkConfigurationSchema.safeParse(input.configuration).success).toBe(true)
      expect(() => compileNetwork(input)).toThrow(
        `Splitter allocation ports require flow semantics and only output spill policies: ${key}`,
      )
    },
  )
})
it.each(['sourceNode', 'targetNode'] as const)(
  'keeps canonical non-flow endpoint quantity independent of rate conversion (%s)',
  type => {
    const input = compilerFixture(),
      baseline = compileNetwork(input),
      key = portKey('state', 'level')
    input.nodes.push({
      id: 'state',
      type,
      position: { x: 0, y: 0 },
      data: {
        ports: [
          {
            portId: 'level',
            category: 'fluid',
            id: 'level',
            amount: 2000,
            unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
          },
        ],
      },
    })
    fixtureValue(input.configuration).ports[key] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'state', actual: 0, minimum: 0, maximum: 0 },
    }
    const before = structuredClone(input),
      model = compileNetwork(input)
    expect(model.ports.find(port => port.key === key)).toMatchObject({
      coefficient: 2,
      variable: null,
      constant: 0,
      semantics: 'state',
      unit: [{ baseUnitId: 'L', exponent: 1 }],
    })
    expect(model.request.variables).toEqual(baseline.request.variables)
    expect(model.request.equalities).toEqual(baseline.request.equalities)
    expect(model.request.inequalities).toEqual(baseline.request.inequalities)
    expect(input).toEqual(before)
  },
)
