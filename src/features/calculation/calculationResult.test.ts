import { fixtureValue } from '../../../fixtures/assertions'
import type { GraphNode } from '@/common/types/graphNode'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { portKey } from '@/common/utils/portAddress'
import { endpointNode } from '../../../fixtures/graphNodes'
import { describe, expect, it } from 'vitest'
import type { LPResponse } from '@/common/types/lp'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { compileNetwork } from './networkCompiler'
import { emptyNetworkConfiguration } from './networkConfig'
import { configureEndpointPorts } from './endpointConfiguration'
import { mapCalculationResult } from './results/calculationResult'
import {
  CalculationSession,
  calculationDocumentKey,
  sameCalculationInputs,
  type CalculationInputs,
} from './calculationSession'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'

const nodes = [
  {
    id: 's',
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: {
      mode: 'limit' as const,
      ports: [{ category: 'item', id: 'water', portId: 'out', amount: 10 }],
    },
  },
  {
    id: 't',
    type: 'targetNode' as const,
    position: { x: 300, y: 0 },
    data: {
      mode: 'demand' as const,
      ports: [{ category: 'item', id: 'water', portId: 'in', amount: 10 }],
    },
  },
]
const edges = [{ id: 'edge', source: 's', target: 't', sourceHandle: 'out', targetHandle: 'in' }]
/**
 * Configure boundary policies for the fixture endpoints.
 * @param endpointNodes - Endpoint nodes whose configured ports should become boundaries.
 * @returns Network configuration with a policy for each fixture port.
 */
const configuration = (endpointNodes = nodes) =>
  endpointNodes.reduce(
    (config, node) => configureEndpointPorts(config, node, DEFAULT_UNIT_SNAPSHOT),
    emptyNetworkConfiguration(),
  )

describe('compiled result presentation', () => {
  it('keeps 10/s input and delivery gross totals and endpoint identities on one Net', () => {
    const model = compileNetwork({
      nodes,
      edges,
      recipes: {},
      configuration: configuration(),
      requestId: 'test',
      documentRevision: 1,
    })
    const response = {
      status: 'limit_reached',
      solution: { values: [10, 10], feasibility: { bound_slacks: [], row_residuals: [] } },
      diagnostics: [],
    } as unknown as LPResponse
    const mapped = mapCalculationResult(model, response)
    expect(mapped.system_inputs).toEqual({ 'item:water': 10 })
    expect(mapped.system_outputs).toEqual({ 'item:water': 10 })
    expect(fixtureValue(mapped.net_summaries)[0]).toMatchObject({
      source: 10,
      delivery: 10,
      spill: 0,
    })
    expect(mapped.node_results).toEqual({
      s: { actual_amounts: { out: 10 }, port_throughputs: { out: 10 } },
      t: { actual_amounts: { in: 10 }, port_throughputs: { in: 10 } },
    })
    useRecipeStore.setState({ recipes: {} })
    useCanvasStore.setState({ nodes, edges })
    useCanvasStore.getState().setCalculationResult(mapped)
    expect(useCanvasStore.getState().calculationStatus).toBe('feasible')
    expect(fixtureValue(useCanvasStore.getState().nodes[1]).data.actual_amounts).toEqual({ in: 10 })
    useCanvasStore.getState().invalidateCalculation()
    expect(useCanvasStore.getState().calculationStatus).toBe('stale')
    expect(fixtureValue(useCanvasStore.getState().nodes[1]).data.actual_amounts).toEqual({ in: 10 })
    expect(useCanvasStore.getState().systemInputs).toEqual({ 'item:water': 10 })
  })

  it('keeps an endpoint named constructor as an own result key in order', () => {
    const sourceId = 'constructor'
    const renamedNodes = nodes.map(node => (node.id === 's' ? { ...node, id: sourceId } : node))
    const model = compileNetwork({
      nodes: renamedNodes,
      edges: edges.map(edge => ({ ...edge, source: sourceId })),
      recipes: {},
      configuration: configuration(renamedNodes),
      requestId: 'constructor-endpoint',
      documentRevision: 1,
    })
    const response = {
      status: 'limit_reached',
      solution: { values: [10, 10], feasibility: { bound_slacks: [], row_residuals: [] } },
      diagnostics: [],
    } as unknown as LPResponse
    // A regression can write these fields to the inherited Object constructor.
    const savedDescriptors = ['actual_amounts', 'port_throughputs'].map(
      key => [key, Object.getOwnPropertyDescriptor(Object, key)] as const,
    )
    let result: ReturnType<typeof mapCalculationResult>
    let mappedDescriptors: (PropertyDescriptor | undefined)[]
    try {
      result = mapCalculationResult(model, response)
      mappedDescriptors = savedDescriptors.map(([key]) =>
        Object.getOwnPropertyDescriptor(Object, key),
      )
    } finally {
      for (const [key, descriptor] of savedDescriptors) {
        if (descriptor) Object.defineProperty(Object, key, descriptor)
        else Reflect.deleteProperty(Object, key)
      }
    }

    const nodeResults = fixtureValue(result.node_results)
    const expected = {
      constructor: { actual_amounts: { out: 10 }, port_throughputs: { out: 10 } },
      t: { actual_amounts: { in: 10 }, port_throughputs: { in: 10 } },
    }
    expect(Object.getPrototypeOf(nodeResults)).toBe(Object.prototype)
    expect(Object.entries(nodeResults)).toEqual(Object.entries(expected))
    expect(JSON.stringify(nodeResults)).toBe(JSON.stringify(expected))
    expect(mappedDescriptors).toEqual(savedDescriptors.map(([, descriptor]) => descriptor))
  })

  it('retains shared boundary ownership, exact quantities, ordering and call isolation', () => {
    const input = compilerFixture()
    fixtureValue(input.configuration).ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: null },
    }
    fixtureValue(input.configuration).ports[portKey('r', 'out')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'spill', capacity: null },
    }
    const recipe = fixtureValue(input.recipes.r)
    recipe.inputs.push({ portId: 'state', category: 'item', id: 'temperature', amount: 300 })
    fixtureValue(input.configuration).ports[portKey('r', 'state')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'state', actual: 300 },
    }
    const model = compileNetwork(input)
    // Isolated projection vector, not solver/response-verifier evidence.
    const values = model.provenance.variables.map(origin =>
      origin.kind === 'operation'
        ? 1.25
        : origin.kind === 'spill'
          ? 0.25
          : origin.kind === 'delivery'
            ? 1
            : origin.nodeId === 'r'
              ? 0.5
              : 0.75,
    )
    const solved = {
      status: 'limit_reached',
      solution: { values, feasibility: { bound_slacks: [], row_residuals: [] } },
      diagnostics: [],
    } as unknown as LPResponse
    const before = structuredClone({ model, solved })
    const result = mapCalculationResult(model, solved)
    expect(result).toEqual({
      bom: {},
      startup: { status: 'needs_confirmation', catalysts: [], cycles: [], preheat: [] },
      status: 'limit_reached',
      node_results: {
        r: {
          operating_equivalent: 1.25,
          recommended_installed: 2,
          fixed_installed: null,
          planned_installed: 2,
          existing_installed: null,
          additional_installed: null,
          utilization: 0.625,
          port_throughputs: { in: 1.25, out: 1.25 },
        },
        s: { actual_amounts: { s: 0.75 }, port_throughputs: { s: 0.75 } },
        t: { actual_amounts: { t: 1 }, port_throughputs: { t: 1 } },
      },
      system_inputs: { 'item:ore': 1.25 },
      system_outputs: { 'item:plate': 1 },
      system_spills: { 'item:plate': 0.25 },
      net_summaries: model.nets.map(net => ({
        id: net.id,
        resourceId: net.resourceId,
        portKeys: net.ports,
        source: net.resourceId === 'item:ore' ? 1.25 : 0,
        delivery: net.resourceId === 'item:plate' ? 1 : 0,
        spill: net.resourceId === 'item:plate' ? 0.25 : 0,
      })),
      message: '已验证可行方案；达到求解限制，尚未证明最优。',
      has_verified_solution: true,
      errors: [],
    })
    expect(Object.keys(result)).toEqual([
      'bom',
      'startup',
      'status',
      'node_results',
      'system_inputs',
      'system_outputs',
      'system_spills',
      'net_summaries',
      'message',
      'has_verified_solution',
      'errors',
    ])
    expect(Object.keys(fixtureValue(result.node_results))).toEqual(['r', 's', 't'])
    expect(Object.keys(fixtureValue(result.node_results?.r))).toEqual([
      'operating_equivalent',
      'recommended_installed',
      'fixed_installed',
      'planned_installed',
      'existing_installed',
      'additional_installed',
      'utilization',
      'port_throughputs',
    ])
    for (const [i, net] of fixtureValue(result.net_summaries).entries())
      expect(net.portKeys).toBe(fixtureValue(model.nets[i]).ports)
    fixtureValue(fixtureValue(result.net_summaries)[0]).source = 999
    expect(mapCalculationResult(model, solved).system_inputs).toEqual({ 'item:ore': 1.25 })
    expect(
      fixtureValue(fixtureValue(mapCalculationResult(model, solved).net_summaries)[0]).source,
    ).toBe(1.25)
    expect({ model, solved }).toEqual(before)
  })

  it('retains no-solution summaries and diagnostic locations without reading ports', () => {
    const model = compileNetwork({
      nodes,
      edges,
      recipes: {},
      configuration: configuration(),
      requestId: 'absent',
      documentRevision: 1,
    })
    const rowId = fixtureValue(model.request.equalities.row_ids[0])
    const variable = fixtureValue(model.request.variables[0])
    const diagnostics: LPResponse['diagnostics'] = [
      {
        code: 'row',
        message: 'row issue',
        path: ['raw-row'],
        row_id: rowId,
        variable_id: null,
        objective_id: null,
      },
      {
        code: 'variable',
        message: 'variable issue',
        path: ['raw-variable'],
        row_id: null,
        variable_id: variable.id,
        objective_id: null,
      },
      {
        code: 'raw',
        message: 'raw issue',
        path: ['raw', 2],
        row_id: null,
        variable_id: null,
        objective_id: null,
      },
    ]
    const absent = { status: 'infeasible', solution: null, diagnostics } as LPResponse
    Object.defineProperty(model, 'ports', {
      /** Fail if a no-solution response prepares port indexes. */
      get() {
        throw new Error('No-solution mapping must not prepare port indexes')
      },
    })
    expect(mapCalculationResult(model, absent)).toEqual({
      bom: {},
      startup: undefined,
      status: 'infeasible',
      node_results: {},
      system_inputs: {},
      system_outputs: {},
      system_spills: {},
      net_summaries: model.nets.map(net => ({
        id: net.id,
        resourceId: net.resourceId,
        portKeys: net.ports,
        source: 0,
        delivery: 0,
        spill: 0,
      })),
      message: 'row issue\nvariable issue\nraw issue',
      has_verified_solution: false,
      errors: [
        {
          node_id: undefined,
          path: fixtureValue(model.provenance.rows[rowId]).portKeys,
          code: 'row',
          message: 'row issue',
        },
        { node_id: 's', path: [portKey('s', 'out')], code: 'variable', message: 'variable issue' },
        { node_id: undefined, path: ['raw', 2], code: 'raw', message: 'raw issue' },
      ],
    })
  })

  it.each([false, true])('retains empty output with solution=%s', withSolution => {
    const model = compileNetwork({
      nodes: [],
      edges: [],
      recipes: {},
      requestId: 'empty',
      documentRevision: 0,
    })
    const solved = {
      status: 'limit_reached',
      solution: withSolution
        ? { values: [], feasibility: { row_residuals: [], bound_slacks: [] } }
        : null,
      diagnostics: [],
    } as unknown as LPResponse
    expect(mapCalculationResult(model, solved)).toEqual({
      bom: {},
      startup: withSolution
        ? { status: 'needs_confirmation', catalysts: [], cycles: [], preheat: [] }
        : undefined,
      status: 'limit_reached',
      node_results: {},
      system_inputs: {},
      system_outputs: {},
      system_spills: {},
      net_summaries: [],
      message: withSolution ? '已验证可行方案；达到求解限制，尚未证明最优。' : '',
      has_verified_solution: withSolution,
      errors: [],
    })
  })

  describe('invalid direct projection inputs', () => {
    /**
     * Compile the endpoints against their reconstructed policies.
     * @returns Compiled fixture with the endpoints and their boundary columns.
     */
    const endpointModel = () =>
      compileNetwork({
        nodes,
        edges,
        recipes: {},
        configuration: configuration(),
        requestId: 'invalid-projection',
        documentRevision: 1,
      })
    /**
     * Create limit-reached evidence with the supplied solution values.
     * @param values - Solver variable values in compiled column order.
     * @returns Partial limit-reached response used by the projection test.
     */
    const response = (values: number[]) =>
      ({
        status: 'limit_reached',
        solution: { values, feasibility: { row_residuals: [], bound_slacks: [] } },
        diagnostics: [],
      }) as unknown as LPResponse

    it.each([0, 1, 3])('rejects a solution vector with %i values for two columns', count => {
      const model = endpointModel()
      const solved = response(Array<number>(count).fill(10))
      expect(() => mapCalculationResult(model, solved)).toThrow(
        `Solution vector has ${count} values for 2 compiled columns`,
      )
    })

    it('rejects a sparse solution vector even when its length matches the model', () => {
      const model = endpointModel()
      const values = [10]
      values.length = 2
      expect(() => mapCalculationResult(model, response(values))).toThrow(
        'Solution value is missing at column 1',
      )
    })

    it('rejects an inherited solution value at a sparse column', () => {
      const model = endpointModel()
      const values = [10]
      values.length = 2
      const prototype = { 1: 10 }
      Object.setPrototypeOf(prototype, Array.prototype)
      Object.setPrototypeOf(values, prototype)
      expect(() => mapCalculationResult(model, response(values))).toThrow(
        'Solution value is missing at column 1',
      )
    })

    it('rejects an undefined value stored at a solution column', () => {
      const model = endpointModel()
      const values = [10, 10]
      Reflect.set(values, 1, undefined)
      expect(() => mapCalculationResult(model, response(values))).toThrow(
        'Solution value is missing at column 1',
      )
    })

    it('reports the column with a missing compiled variable origin', () => {
      const model = endpointModel()
      model.provenance.variables.pop()
      expect(() => mapCalculationResult(model, response([10, 10]))).toThrow(
        'Compiled variable origin is missing at column 1',
      )
    })

    it('rejects an inherited compiled variable origin', () => {
      const model = endpointModel()
      const origins = model.provenance.variables
      const inherited = fixtureValue(origins.pop())
      origins.length = 2
      const prototype = { 1: inherited }
      Object.setPrototypeOf(prototype, Array.prototype)
      Object.setPrototypeOf(origins, prototype)
      expect(() => mapCalculationResult(model, response([10, 10]))).toThrow(
        'Compiled variable origin is missing at column 1',
      )
    })

    it.each([undefined, 'missing'])('keeps the existing missing-Net origin error for %s', netId => {
      const model = endpointModel()
      fixtureValue(model.provenance.variables[0]).netId = netId
      expect(() => mapCalculationResult(model, response([10, 10]))).toThrow(
        'Boundary variable has no compiled Net origin',
      )
    })

    it('reports the missing compiled port named by a boundary variable', () => {
      const model = endpointModel()
      const missingPort = portKey('s', 'missing')
      fixtureValue(model.provenance.variables[0]).portKeys = [missingPort]
      expect(() => mapCalculationResult(model, response([10, 10]))).toThrow(
        `Boundary variable has no compiled port: ${missingPort}`,
      )
    })

    it.each([-1, 0.5, 2])(
      'reports the invalid solution column %s used by a compiled port',
      column => {
        const model = endpointModel()
        const values = Object.assign([10, 10], { '-1': 10, '0.5': 10 })
        fixtureValue(model.ports[0]).variable = column
        expect(() => mapCalculationResult(model, response(values))).toThrow(
          `Solution value is missing at column ${column}`,
        )
      },
    )
  })
  it('cleans removed node configuration and clears all policies on reset', () => {
    useCanvasStore.setState({ nodes, edges, networkConfiguration: configuration() })
    useCanvasStore.getState().setNodes([fixtureValue(nodes[0])])
    expect(Object.keys(useCanvasStore.getState().networkConfiguration.ports)).toEqual([
      '["s","out"]',
    ])
    useCanvasStore.getState().clearAll()
    expect(useCanvasStore.getState().networkConfiguration).toEqual(emptyNetworkConfiguration())
  })
})

describe('calculation lifecycle', () => {
  it('aborts the old request and rejects late results after editing or another run', () => {
    const session = new CalculationSession()
    const first = session.begin()
    const second = session.begin()
    expect(first.signal.aborted).toBe(true)
    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    session.invalidate()
    expect(second.isCurrent()).toBe(false)
    expect(second.signal.aborted).toBe(true)
  })
  it('ignores result and selection changes but detects port, topology and environment edits', () => {
    const key = calculationDocumentKey(nodes, edges, {}, configuration(), DEFAULT_UNIT_SNAPSHOT)
    const resultNodes = nodes.map(node => {
      const changed: GraphNode = structuredClone(node)
      changed.selected = true
      changed.data.actual_amounts = { out: 10 }
      return changed
    })
    expect(
      calculationDocumentKey(resultNodes, edges, {}, configuration(), DEFAULT_UNIT_SNAPSHOT),
    ).toBe(key)
    expect(calculationDocumentKey(nodes, [], {}, configuration(), DEFAULT_UNIT_SNAPSHOT)).not.toBe(
      key,
    )
    expect(
      calculationDocumentKey(nodes, edges, {}, configuration(), {
        ...DEFAULT_UNIT_SNAPSHOT,
        ticksPerSecond: 40,
      }),
    ).not.toBe(key)
  })
  it('retains physical identity after dragging or display-unit changes and invalidates input and target changes', () => {
    const recipe = {
      recipe_id: 'r',
      machine_name: 'Machine',
      system: 'vanilla',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      duration_seconds: 1,
      inputs: [{ portId: 'in', category: 'item', id: 'ore', amount: 1 }],
      outputs: [],
      metadata: {},
    }
    const recipes = { r: recipe }
    const key = calculationDocumentKey(
      nodes,
      edges,
      recipes,
      configuration(),
      DEFAULT_UNIT_SNAPSHOT,
    )
    expect(
      calculationDocumentKey(
        nodes,
        edges,
        { r: { ...recipe, is_implemented: true } },
        configuration(),
        DEFAULT_UNIT_SNAPSHOT,
      ),
    ).toBe(key)
    const displayNodes: GraphNode[] = structuredClone(nodes)
    for (const node of displayNodes) {
      const endpoint = endpointNode(node)
      endpoint.position = { x: endpoint.position.x + 400, y: -100 }
      endpoint.data.ports = endpoint.data.ports.map(port => ({
        ...port,
        displayUnit: [{ baseUnitId: 'count', prefixId: 'kilo', exponent: 1 }],
      }))
    }
    const displayRecipes = {
      r: {
        ...recipe,
        inputs: recipe.inputs.map(port => ({
          ...port,
          displayUnit: [{ baseUnitId: 'count', prefixId: 'kilo', exponent: 1 }],
        })),
      },
    }
    expect(
      calculationDocumentKey(
        displayNodes,
        edges.map(edge => ({ ...edge, selected: true, style: { stroke: 'red' } })),
        displayRecipes,
        configuration(),
        DEFAULT_UNIT_SNAPSHOT,
      ),
    ).toBe(key)
    const changedInput = {
      r: { ...recipe, inputs: [{ ...fixtureValue(recipe.inputs[0]), amount: 2 }] },
    }
    expect(
      calculationDocumentKey(
        displayNodes,
        edges,
        changedInput,
        configuration(),
        DEFAULT_UNIT_SNAPSHOT,
      ),
    ).not.toBe(key)
    const target = configuration()
    fixtureValue(target.ports['["t","in"]']).boundary = {
      kind: 'delivery',
      mode: 'exact',
      amount: 11,
      capacity: null,
    }
    expect(calculationDocumentKey(nodes, edges, recipes, target, DEFAULT_UNIT_SNAPSHOT)).not.toBe(
      key,
    )
    expect(
      calculationDocumentKey(
        nodes,
        [{ ...fixtureValue(edges[0]), targetHandle: 'other' }],
        recipes,
        configuration(),
        DEFAULT_UNIT_SNAPSHOT,
      ),
    ).not.toBe(key)
  })
})

it.each([
  'add node',
  'remove node',
  'reorder nodes',
  'add edge',
  'remove edge',
  'reorder edges',
  'missing node slot',
  'missing edge slot',
  'runtime only',
] as const)('compares calculation inputs after %s', change => {
  const otherEdge = { ...fixtureValue(edges[0]), id: 'other', source: 't', target: 's' }
  const previous: CalculationInputs = [
    nodes,
    [fixtureValue(edges[0]), otherEdge],
    {},
    configuration(),
    DEFAULT_UNIT_SNAPSHOT,
  ]
  const next: CalculationInputs = [...previous]
  if (change === 'add node') next[0] = [...nodes, { ...fixtureValue(nodes[0]), id: 'extra' }]
  if (change === 'remove node') next[0] = nodes.slice(0, 1)
  if (change === 'reorder nodes') next[0] = [...nodes].reverse()
  if (change === 'add edge') next[1] = [...previous[1], { ...otherEdge, id: 'third' }]
  if (change === 'remove edge') next[1] = previous[1].slice(0, 1)
  if (change === 'reorder edges') next[1] = [...previous[1]].reverse()
  if (change === 'missing node slot') {
    next[0] = nodes.slice(0, -1)
    next[0].length = nodes.length
  }
  if (change === 'missing edge slot') {
    next[1] = previous[1].slice(0, -1)
    next[1].length = previous[1].length
  }
  if (change === 'runtime only') {
    next[0] = nodes.map(node => {
      const changed: GraphNode = structuredClone(node)
      changed.selected = true
      changed.data.actual_amounts = { out: 10 }
      return changed
    })
    next[1] = previous[1].map(edge => ({ ...edge, selected: true }))
  }
  expect(sameCalculationInputs(previous, next)).toBe(change === 'runtime only')
  expect(sameCalculationInputs(next, previous)).toBe(change === 'runtime only')
  expect(calculationDocumentKey(...next) === calculationDocumentKey(...previous)).toBe(
    change === 'runtime only',
  )
})
