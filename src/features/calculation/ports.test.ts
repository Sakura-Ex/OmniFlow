import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode, recipeNode } from '../../../fixtures/graphNodes'
import { afterEach, describe, expect, it } from 'vitest'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { UnitExpression } from '@/common/types/units'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import { cloneSubgraph } from '@/features/canvas/cloneSubgraph'
import { buildTopologicalNets } from '../../../fixtures/compiler/legacyTopology'
import { portKey } from '@/common/utils/portAddress'
import { compileNetwork } from './networkCompiler'
import { resolvePortNetworks } from './networkTopology'
import { emptyNetworkConfiguration } from './networkConfig'
import { configureEndpointPorts } from './endpointConfiguration'
import { connectionIssue, graphPorts } from './graphPorts'
import { modifierRegistry } from '@/features/modifier/modifier.registry'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'

const recipe: RecipeNodeData = {
  recipe_id: 'r',
  machine_name: 'Dual water',
  system: 'custom',
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  duration_seconds: 1,
  inputs: [
    { category: 'fluid', id: 'water', portId: 'process', amount: 2 },
    { category: 'fluid', id: 'water', portId: 'cooling', amount: 3 },
  ],
  outputs: [{ category: 'fluid', id: 'water', portId: 'return', amount: 1 }],
  metadata: {},
}
const nodes: Node[] = [
  { id: 'r', type: 'recipeNode' as const, position: { x: 0, y: 0 }, data: recipe },
  ...['a', 'b'].map(id => ({
    id,
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: {
      mode: 'limit' as const,
      ports: [{ category: 'fluid', id: 'water', portId: `source-${id}`, amount: 10 }],
    },
  })),
]
const processEdge: Edge = {
  id: 'a-r',
  source: 'a',
  sourceHandle: 'source-a',
  target: 'r',
  targetHandle: 'process',
}
const edges: Edge[] = [
  processEdge,
  { id: 'b-r', source: 'b', sourceHandle: 'source-b', target: 'r', targetHandle: 'cooling' },
]
/**
 * Apply endpoint policies before compiling the fixture graph.
 * @param nodes - Canvas nodes to compile.
 * @param edges - Explicit edges between the supplied nodes and handles.
 * @param recipes - Recipe definitions keyed by node instance ID.
 * @param environment - Unit definitions used to configure and compile the graph.
 * @returns Compiled graph with endpoint policies in effect.
 */
const compile = (
  nodes: Node[],
  edges: Edge[],
  recipes: Record<string, RecipeNodeData>,
  environment = DEFAULT_UNIT_SNAPSHOT,
) => {
  let configuration = emptyNetworkConfiguration()
  for (const node of nodes) configuration = configureEndpointPorts(configuration, node, environment)
  return compileNetwork({
    nodes,
    edges,
    recipes,
    environment,
    configuration,
    requestId: 'ports-test',
    documentRevision: 1,
  })
}

afterEach(() => {
  delete modifierRegistry.dynamic
})

describe('independent persistent port identities (T07/T08/T22)', () => {
  it.each([
    {
      source: null,
      sourceHandle: 'source-a',
      target: 'r',
      targetHandle: 'process',
      message: 'Missing output port',
    },
    {
      source: 'a',
      sourceHandle: null,
      target: 'r',
      targetHandle: 'process',
      message: 'Missing output port',
    },
    {
      source: 'a',
      sourceHandle: 'source-a',
      target: null,
      targetHandle: 'process',
      message: 'Missing input port',
    },
    {
      source: 'a',
      sourceHandle: 'source-a',
      target: 'r',
      targetHandle: null,
      message: 'Missing input port',
    },
  ])(
    'rejects incomplete indexed connections: $source/$sourceHandle → $target/$targetHandle',
    ({ message, ...connection }) => {
      const graph = normalizeGraph(nodes, edges)
      const ports = graphPorts(graph.nodes, graph.recipes)
      const index = new Map(ports.map(port => [portKey(port.nodeId, port.portId), port]))
      expect(connectionIssue(connection, ports, index)).toContain(message)
      expect(connectionIssue(connection, ports, index)).toBe(connectionIssue(connection, ports))
    },
  )
  it('routes processing water and cooling water independently before aggregating', () => {
    const { recipes } = normalizeGraph(nodes, edges)
    const topology = buildTopologicalNets(nodes, edges, new Map(Object.entries(recipes)))
    const process = fixtureValue(topology.lookup.get(portKey('r', 'process')))
    const cooling = fixtureValue(topology.lookup.get(portKey('r', 'cooling')))
    expect(process).not.toBe(cooling)
    expect(topology.lookup.get(portKey('r', 'return'))).not.toBe(process)
    const model = compile(nodes, edges, recipes)
    expect(
      model.ports
        .filter(port => port.nodeId === 'r' && port.direction === 'input')
        .map(port => port.coefficient),
    ).toEqual([2, 3])
    expect(
      new Set(model.ports.filter(port => port.nodeId === 'r').map(port => port.netId)).size,
    ).toBe(3)
  })
  it('aggregates same-resource input/output only when explicitly wired to the same net', () => {
    const { recipes } = normalizeGraph(nodes, edges)
    const wiring = [
      ...edges,
      { id: 'return', source: 'r', sourceHandle: 'return', target: 'r', targetHandle: 'process' },
    ]
    const model = compile(nodes, wiring, recipes)
    const input = fixtureValue(model.ports.find(port => port.portId === 'process'))
    const output = fixtureValue(model.ports.find(port => port.portId === 'return'))
    expect(input.netId).toBe(output.netId)
    expect(input.coefficient - output.coefficient).toBe(1)
  })
  it('keeps identity and deterministic nets through reorder and JSON round trips', () => {
    const graph = normalizeGraph(nodes, edges)
    const before = buildTopologicalNets(graph.nodes, edges, new Map(Object.entries(graph.recipes)))
    const reordered = structuredClone(graph)
    fixtureValue(reordered.recipes.r).base_inputs.reverse()
    reordered.nodes.reverse()
    const after = buildTopologicalNets(
      JSON.parse(JSON.stringify(reordered.nodes)) as Node[],
      [...edges].reverse(),
      new Map(Object.entries(reordered.recipes)),
    )
    expect(Object.fromEntries(after.lookup)).toEqual(Object.fromEntries(before.lookup))
  })
  it('keeps the canonical Unicode network name across a chain of merging port groups', () => {
    const ids = ['\uE004', '\uE003', '\uE002', '\uE001', '\uE000', '\u{10000}']
    const endpoints: Node[] = ids.map((id, index) => ({
      id,
      type: index % 2 === 0 ? 'sourceNode' : 'targetNode',
      position: { x: 0, y: 0 },
      data: { ports: [{ category: 'fluid', id: 'water', amount: 1, portId: 'p' }] },
    }))
    const chain: Edge[] = ids.slice(1).map((id, index) => {
      const previous = fixtureValue(ids[index])
      return {
        id: String(index),
        source: index % 2 === 0 ? previous : id,
        target: index % 2 === 0 ? id : previous,
        sourceHandle: 'p',
        targetHandle: 'p',
      }
    })
    // UTF-16 orders U+10000 before the BMP private-use characters. Legacy names encode
    // each Unicode code point of ["𐀀","p"] as six hexadecimal digits.
    const legacyName = 'Net_fluid:water_00005b00002201000000002200002c00002200007000002200005d'
    const representative = portKey('\u{10000}', 'p')
    const addresses = ids.map(id => portKey(id, 'p'))
    const networkId = JSON.stringify(['wired', 'fluid:water', representative])
    const ports = graphPorts(endpoints, {})
    for (const wiring of [chain, [...chain].reverse()]) {
      const legacy = buildTopologicalNets(endpoints, wiring, new Map())
      expect(legacy.nets).toEqual(new Map([[legacyName, new Set(addresses)]]))
      const current = resolvePortNetworks(ports, wiring, emptyNetworkConfiguration())
      expect(current.issues).toEqual([])
      expect(current.netByPort).toEqual(new Map(addresses.map(key => [key, networkId])))
    }
  })
  it('checks resource identity after handle resolution, including deleted ports', () => {
    const graph = normalizeGraph(nodes, edges)
    const ports = graphPorts(graph.nodes, graph.recipes)
    expect(connectionIssue(processEdge, ports)).toBeNull()
    expect(connectionIssue({ ...processEdge, targetHandle: 'deleted' }, ports)).toContain(
      'Missing input',
    )
    const incompatible = ports.map(p =>
      p.portId === 'process' ? { ...p, resourceId: 'fluid:oil' } : p,
    )
    expect(connectionIssue(processEdge, incompatible)).toContain('Incompatible resources')
    expect(() =>
      compile(nodes, [{ ...processEdge, targetHandle: 'deleted' }], graph.recipes),
    ).toThrow('a-r')
  })
  it('checks duplicate legacy UIDs instead of assuming they are unique port IDs', () => {
    const raw = {
      ...recipe,
      inputs: recipe.inputs.map(p => ({ ...p, portId: undefined, _uid: 'duplicate' })),
    }
    const graph = normalizeGraph([{ ...recipeNode(nodes[0]), data: raw }], [])
    const ports = fixtureValue(graph.recipes.r).base_inputs
    expect(new Set(ports.map(p => p.portId)).size).toBe(2)
    expect(() =>
      normalizeGraph(
        [
          {
            ...recipeNode(nodes[0]),
            data: { ...recipe, inputs: recipe.inputs.map(p => ({ ...p, portId: 'same' })) },
          },
        ],
        [],
      ),
    ).toThrow('Duplicate portId')
  })
  it('rebuilds copied identities and remaps internal edges without dragging in outside nodes', () => {
    const graph = normalizeGraph(nodes, edges)
    const copied = cloneSubgraph(graph.nodes.slice(0, 2), edges)
    expect(copied.nodes).toHaveLength(2)
    expect(copied.edges).toHaveLength(1)
    const copiedRecipe = fixtureValue(Object.values(copied.recipes)[0])
    const copiedInput = fixtureValue(copiedRecipe.base_inputs[0])
    const copiedEdge = fixtureValue(copied.edges[0])
    expect(copiedInput.portId).not.toBe('process')
    expect(copiedEdge.targetHandle).toBe(copiedInput.portId)
    expect(copiedEdge.sourceHandle).toBe(
      fixtureValue(endpointNode(copied.nodes[1]).data.ports[0]).portId,
    )
    expect(copiedEdge.target).toBe(fixtureValue(copied.nodes[0]).id)
  })
  it('normalizes legacy omissions while copying without changing the input', () => {
    const legacy: Node[] = [
      {
        id: 'legacy',
        type: 'recipeNode',
        position: { x: 1, y: 2 },
        data: {
          ...recipe,
          inputs: [{ category: 'fluid', id: 'water', amount: 2, portId: 'in' }],
          outputs: [],
        },
      },
      { id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { mode: 'infinite' } },
    ]
    const wiring: Edge[] = [
      {
        id: 'internal',
        source: 'legacy',
        sourceHandle: 'dynamic:dyn:water',
        target: 'legacy',
        targetHandle: 'in',
      },
      { id: 'external', source: 'outside', target: 'legacy' },
    ]
    legacy[0] = {
      ...recipeNode(legacy[0]),
      data: {
        ...recipeNode(legacy[0]).data,
        active_modifiers: [{ definition_id: 'dynamic', instance_id: 'dyn', uiState: {} }],
      },
    }
    modifierRegistry.dynamic = {
      id: 'dynamic',
      name: 'Dynamic',
      apiVersion: 2,
      version: 1,
      ui_schema: [],
      /**
       * Return no modifier changes for this case.
       * @returns An empty modifier contribution.
       */
      evaluate: () => ({}),
    }
    const before = structuredClone({ legacy, wiring })
    const copied = cloneSubgraph(legacy, wiring)
    const copiedRecipe = fixtureValue(copied.recipes[fixtureValue(copied.nodeIds.legacy)])
    const copiedInstance = fixtureValue(copiedRecipe.active_modifiers[0])
    const copiedInput = fixtureValue(copiedRecipe.base_inputs[0])
    expect(copiedInput.portId).not.toBe('in')
    expect(copiedRecipe.base_outputs).toEqual([])
    expect(endpointNode(copied.nodes[1]).data.ports).toHaveLength(1)
    expect(copied.edges).toHaveLength(1)
    expect(copied.edges[0]).toMatchObject({
      source: copied.nodeIds.legacy,
      target: copied.nodeIds.legacy,
      sourceHandle: `dynamic:${copiedInstance.instance_id}:water`,
      targetHandle: copiedInput.portId,
    })
    expect(copiedInstance.instance_id).not.toBe('dyn')
    expect({ legacy, wiring }).toEqual(before)
  })
  it('routes dynamic final ports and rejects edges to removed ports (T11)', () => {
    modifierRegistry.dynamic = {
      id: 'dynamic',
      name: 'Dynamic',
      apiVersion: 2,
      version: 1,
      ui_schema: [],
      /**
       * Generate a dynamic water output for the current modifier instance.
       * @param ctx - Modifier context carrying the instance ID for the generated handle.
       * @returns A modifier result with one instance-addressed water output.
       */
      evaluate: ctx => ({
        recipeOutputs: [
          { category: 'fluid', id: 'water', portId: `dynamic:${ctx.instanceId}:water`, amount: 7 },
        ],
      }),
    }
    const dynamic = {
      ...recipe,
      active_modifiers: [{ definition_id: 'dynamic', instance_id: 'dyn', uiState: {} }],
    }
    const graph = normalizeGraph(
      [{ ...recipeNode(nodes[0]), data: dynamic }, ...nodes.slice(1)],
      [],
    )
    const wiring = [
      {
        id: 'dyn',
        source: 'r',
        sourceHandle: 'dynamic:dyn:water',
        target: 'r',
        targetHandle: 'process',
      },
    ]
    const model = compile(graph.nodes, [...edges, ...wiring], graph.recipes)
    expect(model.ports.find(port => port.portId === 'dynamic:dyn:water')?.coefficient).toBe(7)
    expect(() =>
      compile(graph.nodes, [{ ...fixtureValue(wiring[0]), sourceHandle: 'return' }], graph.recipes),
    ).toThrow('Missing output')
    const copied = cloneSubgraph(graph.nodes, [...edges, ...wiring])
    const copiedRecipe = fixtureValue(copied.recipes[fixtureValue(copied.nodeIds.r)])
    const instance = fixtureValue(copiedRecipe.active_modifiers[0])
    expect(instance.instance_id).not.toBe('dyn')
    expect(instance).toMatchObject({ definition_id: 'dynamic', uiState: {} })
    const copiedModel = compile(copied.nodes, copied.edges, copied.recipes)
    expect(
      copiedModel.ports.find(port => port.portId === `dynamic:${instance.instance_id}:water`)
        ?.coefficient,
    ).toBe(7)
    expect(copied.edges.find(edge => edge.source === copied.nodeIds.r)?.sourceHandle).toBe(
      `dynamic:${instance.instance_id}:water`,
    )
    expect(fixtureValue(fixtureValue(graph.recipes.r).active_modifiers[0]).instance_id).toBe('dyn')
  })
  it('accepts reordered compound dimensions and rejects changed powers independently of node order', () => {
    const environment = {
      ...DEFAULT_UNIT_SNAPSHOT,
      definitions: [
        ...DEFAULT_UNIT_SNAPSHOT.definitions,
        ...['10', '2', '\uE000', '\u{10000}'].map(id => ({ id, symbol: id })),
      ],
    }
    const expression: UnitExpression = [
      { baseUnitId: '2', exponent: 1 },
      { baseUnitId: '\uE000', exponent: 2 },
      { baseUnitId: '10', exponent: -1 },
      { baseUnitId: '\u{10000}', exponent: 1 },
    ]
    const endpoints: Node[] = [
      {
        id: 'source',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: {
          ports: [{ portId: 'out', category: 'item', id: 'compound', amount: 1, unit: expression }],
        },
      },
      {
        id: 'target',
        type: 'targetNode',
        position: { x: 0, y: 0 },
        data: {
          ports: [
            {
              portId: 'in',
              category: 'item',
              id: 'compound',
              amount: 1,
              unit: [...expression].reverse(),
            },
          ],
        },
      },
    ]
    const before = structuredClone(endpoints)
    for (const ordered of [endpoints, [...endpoints].reverse()]) {
      expect(
        graphPorts(ordered, {}, environment).map(port => [
          port.nodeId,
          port.portId,
          port.resourceId,
        ]),
      ).toEqual(
        ordered === endpoints
          ? [
              ['source', 'out', 'item:compound'],
              ['target', 'in', 'item:compound'],
            ]
          : [
              ['target', 'in', 'item:compound'],
              ['source', 'out', 'item:compound'],
            ],
      )
    }
    expect(endpoints).toEqual(before)
    const target = fixtureValue(endpointNode(endpoints[1]).data.ports[0])
    target.unit = [{ baseUnitId: '2', exponent: 2 }, ...expression.slice(1)]
    expect(() => graphPorts(endpoints, {}, environment)).toThrow(
      'Incompatible units at target/in for item:compound',
    )
    expect(() => graphPorts([...endpoints].reverse(), {}, environment)).toThrow(
      'Incompatible units at source/out for item:compound',
    )
  })
  it('rejects incompatible quantities for the same resource even on disconnected nets', () => {
    const graph = normalizeGraph(nodes, edges)
    fixtureValue(fixtureValue(graph.recipes.r).base_inputs[0]).unit = [
      { baseUnitId: 'g', exponent: 1 },
    ]
    expect(() => compile(nodes, edges, graph.recipes)).toThrow('Incompatible units')
  })
  it('normalizes explicit endpoint capacities and preserves identities after reorder', () => {
    const source = {
      ...endpointNode(nodes[1]),
      type: 'sourceNode' as const,
      data: {
        mode: 'limit' as const,
        ports: [
          {
            category: 'item',
            id: 'powder',
            portId: 'mass',
            amount: 1,
            unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
          },
          { category: 'item', id: 'ore', portId: 'fraction', amount: 0.25 },
        ],
      },
    }
    const result = compile([source], [], {})
    expect(result.request.variables.map(variable => variable.upper)).toEqual([1000, 0.25])
    const reversed = compile(
      [{ ...source, data: { ...source.data, ports: [...source.data.ports].reverse() } }],
      [],
      {},
    )
    expect(
      Object.fromEntries(result.request.variables.map(variable => [variable.id, variable.upper])),
    ).toEqual(
      Object.fromEntries(reversed.request.variables.map(variable => [variable.id, variable.upper])),
    )
  })
  it('recompiles with explicit TPS and ignores stale preview caches', () => {
    const graph = normalizeGraph(
      [
        {
          ...recipeNode(nodes[0]),
          data: {
            ...recipe,
            inputs: [{ category: 'energy', id: 'gt_eu', amount: 32, time_base: 'rate_per_tick' }],
          },
        },
      ],
      [],
    )
    const energy = fixtureValue(fixtureValue(graph.recipes.r).base_inputs[0])
    const twenty = fixtureValue(
      graphPorts(graph.nodes, graph.recipes).find(port => port.portId === energy.portId),
    )
    const forty = fixtureValue(
      graphPorts(graph.nodes, graph.recipes, {
        ...DEFAULT_UNIT_SNAPSHOT,
        ticksPerSecond: 40,
      }).find(port => port.portId === energy.portId),
    )
    expect(twenty.port.amount).toBe(640)
    expect(forty.port.amount).toBe(1280)
  })
})
