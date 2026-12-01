import { describe, expect, it, vi } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import { recirculationFixture } from '../../../fixtures/compiler/numericalCases'
import { recipeInputSupply } from '../../../fixtures/compiler/inputSupplyCases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { portKey } from '@/common/utils/portAddress'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitEnvironment, UnitSystem } from '@/common/units/UnitSystem'
import { emptyNetworkConfiguration } from './networkConfig'
import * as pipeline from '@/features/modifier/modifier.pipeline'
import { compileNetwork, type NetworkCompileInput } from './networkCompiler'

/** Build a fixed-load fixture with canonical capacity and a qualified state.
 * @returns Complete fixed-installation compiler input.
 */
function capacityAndState(): NetworkCompileInput {
  const input = compilerFixture()
  const recipe = fixtureValue(input.recipes.r)
  recipe.duration_seconds = 10
  recipe.inputs.push(
    {
      portId: 'service',
      category: 'fluid',
      id: 'service',
      amount: 2000,
      unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
      scaling: 'per_installed_machine',
      consumable: false,
    },
    { portId: 'temperature', category: 'item', id: 'temperature', amount: 500 },
  )
  fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: 2 }
  fixtureValue(input.configuration).ports[portKey('r', 'service')] = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'capacity', available: 5 },
  }
  fixtureValue(input.configuration).ports[portKey('r', 'temperature')] = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'state', actual: 500, minimum: 400, maximum: 600 },
  }
  return input
}

/** Build two ratio-linked deliveries with the default machine objective.
 * @returns Complete fixed-ratio compiler input.
 */
function ratioDeliveries(): NetworkCompileInput {
  const input = compilerFixture()
  delete fixtureValue(input.configuration).minimizeMachines
  input.nodes.push({
    id: 'u',
    type: 'targetNode',
    position: { x: 0, y: 0 },
    data: { ports: [{ portId: 'u', category: 'item', id: 'plate', amount: 1 }] },
  })
  input.edges.push({ id: 'c', source: 'r', target: 'u', sourceHandle: 'out', targetHandle: 'u' })
  for (const [id, ratio] of [
    ['t', 1],
    ['u', 3],
  ] as const) {
    fixtureValue(input.configuration).ports[portKey(id, id)] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: {
        kind: 'delivery',
        mode: 'maximize',
        amount: 0,
        capacity: null,
        objective: { priority: 0, weight: 1, scale: 1, ratioGroup: 'products', ratio },
      },
    }
  }
  return input
}

const cases = [
  { id: 'wired recipe', input: compilerFixture() },
  { id: 'splitter 40:60', input: splitterFixture() },
  { id: 'recirculation', input: recirculationFixture() },
  { id: 'recipe input supply', input: recipeInputSupply(compilerFixture, 2.5) },
  { id: 'fixed capacity and state', input: capacityAndState() },
  { id: 'ratio deliveries and default minimization', input: ratioDeliveries() },
  ...installationInputs(compilerFixture),
]

describe('compileNetwork frozen contracts from 4b15231', () => {
  it('uses explicit defaults for an empty graph without inventing model content', () => {
    const model = compileNetwork({
      nodes: [],
      edges: [],
      recipes: {},
      requestId: 'empty',
      documentRevision: 0,
    })
    expect(model.environment).toEqual(DEFAULT_UNIT_SNAPSHOT)
    expect(model.configuration).toEqual(emptyNetworkConfiguration())
    expect(model.request).toMatchObject({
      request_id: 'empty',
      document_revision: 0,
      variables: [],
      equalities: { row_ids: [], rhs: [], entries: [] },
      inequalities: { row_ids: [], rhs: [], entries: [] },
      objectives: [],
      solver_options: { time_limit_ms: 10000 },
    })
  })

  it.each(cases)(
    '$id preserves ports, nets, LP, provenance and fingerprint without changing inputs',
    ({ input }) => {
      const before = structuredClone(input)
      const { ports, nets, request, provenance, fingerprint } = compileNetwork(input)
      expect({ ports, nets, request, provenance, fingerprint }).toMatchSnapshot()
      expect(input).toEqual(before)
    },
  )

  it('evaluates two real recipe instances once each and retains their separate operation columns', () => {
    const input = compilerFixture()
    input.nodes.push({ id: 'r2', type: 'recipeNode', position: { x: 1, y: 0 }, data: {} })
    input.recipes.r2 = structuredClone(fixtureValue(input.recipes.r))
    input.edges.push(
      { id: 'c', source: 's', target: 'r2', sourceHandle: 's', targetHandle: 'in' },
      { id: 'd', source: 'r2', target: 't', sourceHandle: 'out', targetHandle: 't' },
    )
    const raw = { ...structuredClone(DEFAULT_UNIT_SNAPSHOT), ticksPerSecond: 40 }
    const rawKey = pipeline.runModifierPipeline(fixtureValue(input.recipes.r), raw).cache_key
    const canonical = UnitSystem.from(raw).snapshot
    const canonicalModel = compileNetwork({ ...input, environment: canonical })
    const spy = vi.spyOn(pipeline, 'runModifierPipeline')
    const prepare = vi.spyOn(UnitSystem, 'from')
    try {
      const model = compileNetwork({ ...input, environment: raw })
      const prepared = fixtureValue(spy.mock.calls[0])[1]
      expect(prepared).toBeInstanceOf(UnitEnvironment)
      expect(fixtureValue(spy.mock.calls[1])[1]).toBe(prepared)
      expect(spy.mock.calls).toEqual([
        [input.recipes.r, prepared],
        [input.recipes.r2, prepared],
      ])
      expect(prepare).toHaveBeenCalledExactlyOnceWith(raw)
      expect(model.environment).toEqual(raw)
      expect(model.environment).not.toBe(raw)
      const recipe = fixtureValue(model.recipes.r)
      expect(recipe.cache_key).toBe(rawKey)
      expect(recipe.cache_key).not.toBe(fixtureValue(canonicalModel.recipes.r).cache_key)
      expect(model.fingerprint).not.toBe(canonicalModel.fingerprint)
      raw.ticksPerSecond = 80
      expect(model.environment.ticksPerSecond).toBe(40)
      expect(recipe.cache_key).toBe(rawKey)
      expect(model.request.variables.slice(0, 2)).toEqual([
        { id: 'operation:r', lower: 0, upper: null },
        { id: 'operation:r2', lower: 0, upper: null },
      ])
      expect(model.ports.filter(port => port.nodeId === 'r2').map(port => port.variable)).toEqual([
        1, 1,
      ])
    } finally {
      spy.mockRestore()
      prepare.mockRestore()
    }
  })

  it('keeps the complete model stable across graph order and request metadata changes', () => {
    const input = compilerFixture()
    const baseline = compileNetwork(input)
    input.nodes.reverse()
    input.edges.reverse()
    input.requestId = 'reordered'
    input.documentRevision = 7
    input.timeLimitMs = 2500
    expect(compileNetwork(input)).toEqual({
      ...baseline,
      request: {
        ...baseline.request,
        request_id: 'reordered',
        document_revision: 7,
        solver_options: { time_limit_ms: 2500 },
      },
    })
  })

  it('retains full arithmetic error context and cause chain', () => {
    const input = recirculationFixture([Number.MIN_VALUE])
    fixtureValue(input.recipes.r).duration_seconds = 2
    let failure: unknown
    try {
      compileNetwork(input)
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    if (!(failure instanceof Error)) throw new Error('Expected compiler error')
    expect(failure.message).toMatchSnapshot()
    expect(failure.cause).toMatchObject({
      name: 'ResourceConversionError',
      portId: 'feed-0',
      resourceId: 'item:ore',
      cause: { message: 'Quantity division: underflow to zero' },
    })
  })

  it.each([
    {
      id: 'duplicate node identity',
      /**
       * Duplicate a node identity.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        input.nodes.push(structuredClone(fixtureValue(input.nodes[0])))
      },
      message: 'Duplicate node identity',
    },
    {
      id: 'missing recipe',
      /**
       * Remove the recipe for an existing machine.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        delete input.recipes.r
      },
      message: 'Missing recipe: r',
    },
    {
      id: 'invalid recipe duration',
      /**
       * Set the machine cycle duration to zero.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(input.recipes.r).duration_seconds = 0
      },
      message: 'Value must be positive',
    },
    {
      id: 'stale port configuration',
      /**
       * Attach a port policy to a deleted port.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(input.configuration).ports[portKey('r', 'deleted')] = {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
        }
      },
      message: 'Configuration references missing port: ["r","deleted"]',
    },
    {
      id: 'stale machine configuration',
      /**
       * Attach a machine policy to a deleted machine.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(input.configuration).machines.deleted = { installed: 1, operatingUpper: null }
      },
      message: 'Configuration references missing machine: deleted',
    },
    {
      id: 'deleted wire handle',
      /**
       * Point the edge at a missing handle.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(input.edges[0]).targetHandle = 'deleted'
      },
      message: 'Edge a: Missing input port: r/deleted',
    },
    {
      id: 'missing boundary',
      /**
       * Remove the source port policy.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('s', 's'))
      },
      message: 'Endpoint requires explicit source/delivery/spill: ["s","s"]',
    },
    {
      id: 'fixed load without installation',
      /**
       * Switch an input to installed-machine scaling.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(fixtureValue(input.recipes.r).inputs[0]).scaling = 'per_installed_machine'
      },
      message: 'Fixed installation required for fixed load: ["r","in"]',
    },
    {
      id: 'exact demand above capacity',
      /**
       * Set exact demand above the delivery capacity.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
          kind: 'delivery',
          mode: 'exact',
          amount: 11,
          capacity: 10,
        }
      },
      message: 'Exact delivery exceeds configured capacity: ["t","t"]',
    },
    {
      id: 'source endpoint with spill policy',
      /**
       * Give a source port a spill policy.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
          kind: 'spill',
          capacity: null,
        }
      },
      message: 'Source endpoint requires explicit source: ["s","s"]',
    },
    {
      id: 'delivery on output port',
      /**
       * Assign a delivery boundary directly to a machine output.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(input.configuration).ports[portKey('r', 'out')] = {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary: { kind: 'delivery', mode: 'exact', amount: 1, capacity: null },
        }
      },
      message: 'Delivery requires input port: ["r","out"]',
    },
    {
      id: 'maximize without objective',
      /**
       * Request maximum delivery without supplying an objective.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
          kind: 'delivery',
          mode: 'maximize',
          amount: 0,
          capacity: null,
        }
      },
      message: 'Maximize requires explicit priority and scale: ["t","t"]',
    },
    {
      id: 'negative endpoint amount',
      /**
       * Give the source endpoint a negative quantity.
       * @param input - Mutable compiler input to corrupt for this validation case.
       */
      mutate: (input: NetworkCompileInput) => {
        fixtureValue(
          endpointNode(fixtureValue(input.nodes.find(node => node.id === 's'))).data.ports[0],
        ).amount = -1
      },
      message: 'Invalid quantity/resource: ["s","s"]',
    },
  ])('$id preserves the located error', ({ mutate, message }) => {
    const input = compilerFixture()
    mutate(input)
    expect(() => compileNetwork(input)).toThrow(new Error(message))
  })

  it('rejects conflicting capacities declared for one global pool', () => {
    const input = compilerFixture()
    for (const [id, available] of [
      ['service-a', 5],
      ['service-b', 6],
    ] as const) {
      fixtureValue(input.recipes.r).inputs.push({
        portId: id,
        category: 'item',
        id: 'service',
        amount: 2,
        routing_mode: 'global',
      })
      fixtureValue(input.configuration).ports[portKey('r', id)] = {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'capacity', available },
      }
    }
    expect(() => compileNetwork(input)).toThrow(
      new Error(
        'Conflicting capacity on shared pool: ["global","document","item:service","default"]',
      ),
    )
  })

  it('rejects contradictory spill declarations for a wired pool', () => {
    const input = compilerFixture()
    fixtureValue(input.configuration).ports[portKey('r', 'out')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'forbid_spill' },
    }
    fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
      kind: 'spill',
      capacity: null,
    }
    expect(() => compileNetwork(input)).toThrow(
      new Error(
        'Conflicting spill policies on shared Net: ["wired","item:plate","[\\"r\\",\\"out\\"]"]',
      ),
    )
  })

  it('rejects an incomplete ratio group after a delivery is removed', () => {
    const input = ratioDeliveries()
    input.nodes = input.nodes.filter(node => node.id !== 'u')
    input.edges = input.edges.filter(edge => edge.target !== 'u')
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('u', 'u'))
    expect(() => compileNetwork(input)).toThrow(
      new Error('Fixed-ratio group requires at least two members: products'),
    )
  })

  it.each(['priority', 'direction'] as const)(
    'rejects ratio objectives with mismatched %s',
    mismatch => {
      const input = ratioDeliveries()
      if (mismatch === 'priority') {
        fixtureValue(fixtureValue(input.configuration).ports[portKey('u', 'u')]).boundary = {
          kind: 'delivery',
          mode: 'maximize',
          amount: 0,
          capacity: null,
          objective: { priority: 1, weight: 1, scale: 1, ratioGroup: 'products', ratio: 3 },
        }
      } else {
        fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
          kind: 'source',
          capacity: 10,
          cost: { priority: 0, weight: 1, scale: 1, ratioGroup: 'products', ratio: 1 },
        }
      }
      expect(() => compileNetwork(input)).toThrow(
        new Error('Fixed-ratio group must share priority and objective direction: products'),
      )
    },
  )

  it('reports invalid recipe input before stale policies or wires', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).duration_seconds = 0
    fixtureValue(input.configuration).ports[portKey('r', 'deleted')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
    }
    fixtureValue(input.edges[0]).targetHandle = 'deleted'
    expect(() => compileNetwork(input)).toThrow(new Error('Value must be positive'))
    fixtureValue(input.recipes.r).duration_seconds = 1
    expect(() => compileNetwork(input)).toThrow(
      new Error('Configuration references missing port: ["r","deleted"]'),
    )
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('r', 'deleted'))
    expect(() => compileNetwork(input)).toThrow(new Error('Edge a: Missing input port: r/deleted'))
  })

  it('requires a source for fixed installation consumption even when it has no operation column', () => {
    const input = compilerFixture()
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).scaling = 'per_installed_machine'
    fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: null }
    input.nodes = input.nodes.filter(node => node.id !== 's')
    input.edges = input.edges.filter(edge => edge.source !== 's')
    Reflect.deleteProperty(fixtureValue(input.configuration).ports, portKey('s', 's'))
    expect(() => compileNetwork(input)).toThrow(
      new Error('Missing positive flow source: ["r","in"]'),
    )
  })

  it('rejects an implicit machine objective after the maximum representable user priority', () => {
    const input = compilerFixture()
    delete fixtureValue(input.configuration).minimizeMachines
    fixtureValue(fixtureValue(input.configuration).ports[portKey('s', 's')]).boundary = {
      kind: 'source',
      capacity: 10,
      cost: { priority: Number.MAX_SAFE_INTEGER, weight: 1, scale: 1 },
    }
    expect(() => compileNetwork(input)).toThrow(
      new Error('Reserve a safe priority after user objectives for machine minimization'),
    )
  })
})
