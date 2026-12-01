import { describe, expect, expectTypeOf, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitEnvironment } from '@/common/units/UnitSystem'
import { portKey } from '@/common/utils/portAddress'
import { NetworkConfigurationSchema, emptyNetworkConfiguration } from './networkConfig'
import type { ModifierPipelinePayload } from '@/features/modifier/modifier.pipeline'
import type { NetworkCompileInput } from './networkCompiler'
import { collectPorts } from './networkCompiler/ports'
import { assembleNetworks } from './networkCompiler/networks'
import { assembleModel } from './networkCompiler/model'
import { stable } from './networkCompiler/identity'

/** Resolve the same explicit environment and policies as the public entry point.
 * @param input - Complete real compiler fixture.
 * @returns Independently inspectable collection and resolved policy.
 */
function collect(input: NetworkCompileInput) {
  const environment = input.environment ?? DEFAULT_UNIT_SNAPSHOT
  const units = new UnitEnvironment(environment)
  const configuration = NetworkConfigurationSchema.parse(
    input.configuration ?? emptyNetworkConfiguration(),
  )
  return { collected: collectPorts(input, units, configuration), configuration }
}

it('retains null placeholders for non-JSON values in sorted compiler identities', () => {
  expect(stable({ z: undefined, a: [Symbol('unspecified'), undefined] })).toBe(
    '{"a":[null,null],"z":null}',
  )
})

describe('networkCompiler port collection boundary', () => {
  it('preserves the pipeline quantity contract in collected and compiled recipe evidence', () => {
    /** Recipe evidence at the collection boundary. */
    type CollectedRecipe = ReturnType<typeof collectPorts>['recipes'][string]
    /** Recipe evidence returned by the public compiler. */
    type CompiledRecipe = ReturnType<
      typeof import('./networkCompiler').compileNetwork
    >['recipes'][string]
    expectTypeOf<CollectedRecipe>().toEqualTypeOf<ModifierPipelinePayload>()
    expectTypeOf<CompiledRecipe>().toEqualTypeOf<ModifierPipelinePayload>()
    const { collected } = collect(compilerFixture())
    expect(
      fixtureValue(collected.recipes.r).final_ports.map(({ port }) => port.quantity_amount),
    ).toEqual([1, 1])
  })

  it('keeps accelerated flow separate from fixed installed capacity and canonical units', () => {
    const input = compilerFixture()
    const recipe = fixtureValue(input.recipes.r)
    recipe.active_modifiers = [
      { instance_id: 'speed', definition_id: 'time_multiplier', uiState: { multiplier: 0.25 } },
    ]
    recipe.inputs.push({
      portId: 'service',
      category: 'fluid',
      id: 'service',
      amount: 2000,
      unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
      scaling: 'per_installed_machine',
      consumable: false,
    })
    fixtureValue(input.configuration).ports[portKey('r', 'service')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 10 },
    }
    fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: 2 }
    const before = structuredClone(input)
    const { collected } = collect(input)
    expect(collected.ports.find(port => port.portId === 'in')).toMatchObject({
      coefficient: 4,
      variable: 0,
      constant: 0,
      netId: '',
      semantics: 'flow',
    })
    expect(collected.ports.find(port => port.portId === 'service')).toMatchObject({
      coefficient: 2,
      variable: null,
      constant: 6,
      netId: '',
      semantics: 'capacity',
      unit: [{ baseUnitId: 'L', exponent: 1 }],
    })
    expect(fixtureValue(collected.recipes.r).bom_occupancy).toEqual([])
    expect(input).toEqual(before)
  })

  it('converts endpoint milli-litres to canonical litres per second', () => {
    const input = compilerFixture()
    endpointNode(fixtureValue(input.nodes.find(node => node.id === 's'))).data.ports = [
      {
        portId: 's',
        category: 'fluid',
        id: 'water',
        amount: 2000,
        unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
      },
    ]
    const { collected } = collect(input)
    expect(collected.ports.find(port => port.nodeId === 's')).toMatchObject({
      coefficient: 2,
      variable: null,
      constant: 0,
      unit: [
        { baseUnitId: 'L', exponent: 1 },
        { baseUnitId: 's', exponent: -1 },
      ],
    })
  })
})

describe('networkCompiler network boundary', () => {
  it('links scoped global ports without changing collected ports', () => {
    const input = compilerFixture()
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).routing_mode = 'global'
    fixtureValue(
      endpointNode(fixtureValue(input.nodes.find(node => node.id === 's'))).data.ports[0],
    ).routing_mode = 'global'
    input.edges = input.edges.filter(edge => edge.source !== 's')
    const { collected, configuration } = collect(input)
    const before = structuredClone(collected)
    const networks = assembleNetworks(collected, input.edges, configuration)
    expect(networks.nets.find(net => net.resourceId === 'item:ore')).toEqual({
      id: '["global","document","item:ore","default"]',
      resourceId: 'item:ore',
      ports: [portKey('r', 'in'), portKey('s', 's')],
      semantics: 'flow',
    })
    expect(collected).toEqual(before)
    expect(networks.ports.every(port => port.netId !== '')).toBe(true)
  })

  it.each([
    { target: 't', message: 'Splitter input and output cannot share a Net: f' },
    { target: 'u', message: 'Splitter outputs cannot merge into one Net: f' },
  ])('rejects a wire that merges splitter pools via $target', ({ target, message }) => {
    const input = splitterFixture()
    input.edges.push(
      target === 't'
        ? { id: 'merge', source: 's', sourceHandle: 's', target, targetHandle: target }
        : { id: 'merge', source: 'f', sourceHandle: 'a', target, targetHandle: target },
    )
    const { collected, configuration } = collect(input)
    expect(() => assembleNetworks(collected, input.edges, configuration)).toThrow(
      new Error(message),
    )
  })

  it('rejects flow and capacity sharing one pool', () => {
    const input = compilerFixture()
    fixtureValue(input.configuration).ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 5 },
    }
    const { collected, configuration } = collect(input)
    expect(() => assembleNetworks(collected, input.edges, configuration)).toThrow(
      new Error('Mixed mathematical semantics: ["s","s"]'),
    )
  })
})

describe('networkCompiler mathematical model boundary', () => {
  it('keeps a retained document machine objective off splitter throughput', () => {
    const input = splitterFixture()
    fixtureValue(input.configuration).minimizeMachines = { priority: 10, weight: 1, scale: 1 }
    const { collected, configuration } = collect(input)
    const networks = assembleNetworks(collected, input.edges, configuration)
    const model = assembleModel(collected, networks, configuration)
    expect(model.mathematical.objectives.map(layer => layer.priority)).toEqual([0])
    expect(
      model.mathematical.objectives
        .flatMap(layer => layer.coefficients)
        .map(coefficient => coefficient.col),
    ).toEqual([2, 3])
  })

  it('assembles the independent 40:60 allocation equations and gross evidence', () => {
    const input = splitterFixture()
    const { collected, configuration } = collect(input)
    const networks = assembleNetworks(collected, input.edges, configuration)
    const before = structuredClone({ collected, networks, configuration })
    const model = assembleModel(collected, networks, configuration)
    expect(model.mathematical.variables).toEqual([
      { id: 'splitter:f', lower: 0, upper: null },
      { id: 'source:["s","s"]', lower: 0, upper: 10 },
      { id: 'delivery:["t","t"]', lower: 0, upper: null },
      { id: 'delivery:["u","u"]', lower: 0, upper: null },
    ])
    expect(model.mathematical.equalities).toEqual({
      row_ids: ['flow:0', 'flow:1', 'flow:2'],
      rhs: [0, 0, 0],
      entries: [
        { row: 0, col: 0, value: -1 },
        { row: 0, col: 1, value: 1 },
        { row: 1, col: 0, value: 0.4 },
        { row: 1, col: 2, value: -1 },
        { row: 2, col: 0, value: 0.6 },
        { row: 2, col: 3, value: -1 },
      ],
    })
    expect(model.mathematical.objectives).toEqual([
      {
        id: 'priority:0',
        priority: 0,
        coefficients: [
          { col: 2, value: -1 },
          { col: 3, value: -1 },
        ],
        normalization_scale: 1,
        abs_tolerance: 1e-8,
        rel_tolerance: 1e-9,
      },
    ])
    expect(model.provenance.variables[0]).toEqual({
      kind: 'splitter',
      nodeId: 'f',
      portKeys: [portKey('f', 'in'), portKey('f', 'a'), portKey('f', 'b')],
      unit: [
        { baseUnitId: 'item', exponent: 1 },
        { baseUnitId: 's', exponent: -1 },
      ],
    })
    expect(model.provenance.rows['flow:1']).toEqual({
      kind: 'conservation',
      netId: '["wired","item:ore","[\\"f\\",\\"a\\"]"]',
      portKeys: [portKey('f', 'a'), portKey('t', 't')],
    })
    expect({ collected, networks, configuration }).toEqual(before)
  })

  it('adds exact delivery bounds and the default operation objective after user objectives', () => {
    const input = compilerFixture()
    delete fixtureValue(input.configuration).minimizeMachines
    fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
      kind: 'delivery',
      mode: 'exact',
      amount: 2.5,
      capacity: 10,
    }
    fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
      kind: 'source',
      capacity: 10,
      cost: { priority: 4, weight: 2, scale: 5 },
    }
    const { collected, configuration } = collect(input)
    const networks = assembleNetworks(collected, input.edges, configuration)
    const model = assembleModel(collected, networks, configuration)
    expect(model.mathematical.variables[2]).toEqual({
      id: 'delivery:["t","t"]',
      lower: 2.5,
      upper: 2.5,
    })
    expect(
      model.mathematical.objectives.map(({ priority, coefficients }) => ({
        priority,
        coefficients,
      })),
    ).toEqual([
      { priority: 4, coefficients: [{ col: 1, value: 0.4 }] },
      { priority: 5, coefficients: [{ col: 0, value: 1 }] },
    ])
  })
})
