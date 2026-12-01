import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { CalculateResponse } from '@/common/types/api'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { deriveBrowserObjects, filterBrowserObjects } from './objectBrowser'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'

const recipe: RecipeNodeData = {
  recipe_id: 'press-plate',
  machine_name: '精密压板机',
  system: 'custom',
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  duration_seconds: 2,
  inputs: [{ portId: 'ore-in', category: 'item', id: 'mod:ore', amount: 2 }],
  outputs: [{ portId: 'plate-out', category: 'item', id: 'plate', amount: 1 }],
  metadata: {},
}

const nodes: Node[] = [
  {
    id: 'press-42',
    type: 'recipeNode',
    position: { x: 10, y: 20 },
    selected: true,
    data: { label: 'stale label' },
  },
  {
    id: 'source-17',
    type: 'sourceNode',
    position: { x: -300, y: 40 },
    data: { ports: [{ portId: 'source-out', category: 'item', id: 'mod:ore', amount: 3 }] },
  },
]

/**
 * Clone the graph and attach recipe metadata for browser queries.
 * @returns Independent browser query input with graph and recipe data.
 */
const input = () => ({
  nodes: structuredClone(nodes),
  recipes: { 'press-42': structuredClone(recipe) },
  edges: [
    {
      id: 'wire',
      source: 'source-17',
      sourceHandle: 'source-out',
      target: 'press-42',
      targetHandle: 'ore-in',
    },
  ],
  environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
  entries: { 'item:mod:ore': { displayName: 'Rich Iron Ore' } },
  issues: [],
})

it.each(['Global_item', 'Net_item', 'Void_item', 'item'])(
  'retains qualified %s resource names in object browsing',
  category => {
    const endpoint: Node = {
      id: 'source',
      type: 'sourceNode',
      position: { x: 0, y: 0 },
      data: {
        ports: [
          {
            portId: 'out',
            category,
            id: 'iron_ingot',
            amount: 1,
            unit: [{ baseUnitId: 'item', exponent: 1 }],
          },
        ],
      },
    }
    const objects = deriveBrowserObjects({
      ...input(),
      nodes: [endpoint],
      recipes: {},
      edges: [],
      entries: {},
    })
    expect(objects).toMatchObject([{ name: 'iron_ingot', resourceIds: [`${category}:iron_ingot`] }])
    expect(
      filterBrowserObjects(objects, 'iron_ingot', { resourceId: `${category}:iron_ingot` }),
    ).toHaveLength(1)
  },
)

it('browses unfinished endpoints, missing recipes and splitters without inventing resources', () => {
  const incomplete: Node[] = [
    { id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: {} },
    { id: 'target', type: 'targetNode', position: { x: 0, y: 0 }, data: {} },
    { id: 'missing', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} },
    {
      id: 'split',
      type: 'splitterNode',
      position: { x: 0, y: 0 },
      data: {
        capacity: 3,
        input: { portId: 'in', category: 'item', id: 'ore', amount: 1 },
        outputs: [{ portId: 'out', category: 'item', id: 'ore', amount: 1, ratio: 1 }],
      },
    },
  ]
  const objects = deriveBrowserObjects({ ...input(), nodes: incomplete, recipes: {}, edges: [] })
  expect(objects.map(({ id, resourceIds, hasIssue }) => ({ id, resourceIds, hasIssue }))).toEqual([
    { id: 'source', resourceIds: [], hasIssue: false },
    { id: 'target', resourceIds: [], hasIssue: false },
    { id: 'missing', resourceIds: [], hasIssue: true },
    { id: 'split', resourceIds: ['item:ore'], hasIssue: false },
  ])
})

it('finds authoritative names, identities and registered resource names without changing the model', () => {
  const data = input()
  const before = structuredClone(data)
  const objects = deriveBrowserObjects(data)
  expect(filterBrowserObjects(objects, '精密').map(row => row.id)).toEqual(['press-42'])
  expect(filterBrowserObjects(objects, 'PRESS-42').map(row => row.id)).toEqual(['press-42'])
  expect(filterBrowserObjects(objects, 'rich ore').map(row => row.id)).toEqual([
    'press-42',
    'source-17',
  ])
  expect(filterBrowserObjects(objects, 'item:mod:ore')).toHaveLength(2)
  expect(filterBrowserObjects(objects, 'absent')).toEqual([])
  expect(filterBrowserObjects(objects, '   ')).toEqual(objects)
  expect(objects.every(row => !row.hasIssue)).toBe(true)
  expect(fixtureValue(objects[0]).name).toBe(recipe.machine_name)
  expect(data).toEqual(before)
})

it('keeps broken recipes searchable and marks only affected nodes with actual issue evidence', () => {
  const data = input()
  data.nodes.push({
    id: 'unrelated',
    type: 'sourceNode',
    position: { x: 3, y: 4 },
    data: { ports: [] },
  })
  data.recipes['press-42'].active_modifiers = [
    { instance_id: 'bad', definition_id: 'missing-definition', uiState: {} },
  ]
  const objects = deriveBrowserObjects(data)
  expect(filterBrowserObjects(objects, 'plate')).toHaveLength(1)
  expect(objects.find(row => row.id === 'press-42')?.hasIssue).toBe(true)
  expect(objects.find(row => row.id === 'source-17')?.hasIssue).toBe(true)
  expect(objects.find(row => row.id === 'unrelated')?.hasIssue).toBe(false)
})

it('uses explicit error locations and excludes stale diagnostic evidence', () => {
  const data = input()
  const diagnostics = {
    status: 'stale' as const,
    message: '',
    assumptions: [],
    issues: [
      {
        rowId: 'net:old',
        kind: 'missing_supply' as const,
        amount: 1,
        scale: 1,
        nodeIds: ['source-17'],
        portKeys: [],
      },
    ],
  }
  const objects = deriveBrowserObjects({
    ...data,
    diagnostics,
    issues: [
      {
        path: ['ports', JSON.stringify(['press-42', 'ore-in'])],
        code: 'invalid',
        message: 'Invalid value',
      },
    ],
  })
  expect(objects.find(row => row.id === 'press-42')?.hasIssue).toBe(true)
  expect(objects.find(row => row.id === 'source-17')?.hasIssue).toBe(false)
  expect(
    deriveBrowserObjects({ ...data, diagnostics: { ...diagnostics, status: 'explained' } }).find(
      row => row.id === 'source-17',
    )?.hasIssue,
  ).toBe(true)
})

it('combines type or issue filters with search and stable sorting without changing document order', () => {
  const data = input()
  const objects = deriveBrowserObjects({
    ...data,
    issues: [{ node_id: 'press-42', path: [], code: 'invalid', message: 'Invalid' }],
  })
  const before = structuredClone(objects)
  expect(filterBrowserObjects(objects, 'ore', { kind: 'sourceNode' }).map(row => row.id)).toEqual([
    'source-17',
  ])
  expect(filterBrowserObjects(objects, '', { kind: 'issues' }).map(row => row.id)).toEqual([
    'press-42',
  ])
  expect(filterBrowserObjects(objects, 'missing', { kind: 'issues' })).toEqual([])
  const tied = objects.map(object => ({ ...object, name: 'same' }))
  expect(filterBrowserObjects(tied, '', { sort: 'name' }).map(row => row.id)).toEqual(
    objects.map(row => row.id),
  )
  const named = objects.map((object, index) => ({ ...object, name: index ? 'Line 2' : 'Line 10' }))
  expect(filterBrowserObjects(named, '', { sort: 'name' }).map(row => row.id)).toEqual([
    'source-17',
    'press-42',
  ])
  expect(filterBrowserObjects(objects, '', { sort: 'document' })).toEqual(objects)
  expect(objects).toEqual(before)
  expect(fixtureValue(data.nodes[0]).selected).toBe(true)
})

it('filters complete resource identities exactly, including equal names across categories', () => {
  const data = input()
  data.nodes.push({
    id: 'fluid',
    type: 'sourceNode',
    position: { x: 0, y: 0 },
    data: { ports: [{ portId: 'fluid', category: 'fluid', id: 'mod:ore', amount: 1 }] },
  })
  const objects = deriveBrowserObjects({
    ...data,
    entries: { ...data.entries, 'fluid:mod:ore': { displayName: 'Rich Iron Ore' } },
  })
  expect(
    filterBrowserObjects(objects, '', { resourceId: 'item:mod:ore' }).map(row => row.id),
  ).toEqual(['press-42', 'source-17'])
  expect(
    filterBrowserObjects(objects, 'rich ore', { resourceId: 'fluid:mod:ore' }).map(row => row.id),
  ).toEqual(['fluid'])
  expect(filterBrowserObjects(objects, '', { resourceId: 'mod:ore' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { resourceId: 'ITEM:mod:ore' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { resourceId: '' })).toEqual(objects)
})

it('keeps explicit utility input/output resources searchable when a recipe cannot evaluate', () => {
  const data = input()
  data.recipes['press-42'].duration_seconds = 0
  data.recipes['press-42'].base_utility_inputs = [
    { portId: 'coolant', category: 'fluid', id: 'dedicated-coolant', amount: 1 },
  ]
  data.recipes['press-42'].base_utility_outputs = [
    { portId: 'waste-heat', category: 'energy', id: 'dedicated-heat', amount: 1 },
  ]
  const objects = deriveBrowserObjects(data)
  for (const resourceId of ['fluid:dedicated-coolant', 'energy:dedicated-heat']) {
    expect(filterBrowserObjects(objects, '', { resourceId }).map(row => row.id)).toEqual([
      'press-42',
    ])
  }
  expect(fixtureValue(objects[0]).hasIssue).toBe(true)
})

it('retains real type-generated utility resources from authoritative recipes after modifier failure', () => {
  const data = input()
  const machine = ensureRecipeDataShape({
    ...recipe,
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 32 },
  })
  machine.active_modifiers.push({
    instance_id: 'bad',
    definition_id: 'missing-modifier',
    uiState: {},
  })
  data.recipes['press-42'] = machine
  const objects = deriveBrowserObjects(data)
  expect(fixtureValue(objects[0]).hasIssue).toBe(true)
  expect(
    filterBrowserObjects(objects, '', { resourceId: 'energy:gt_eu' }).map(row => row.id),
  ).toEqual(['press-42'])
})

it.each([
  [1, 'running'],
  [1e-15, 'running'],
  [0, 'idle'],
  [-0, 'idle'],
  [-1, 'unknown'],
  [NaN, 'unknown'],
  [Infinity, 'unknown'],
  [undefined, 'unknown'],
  [null, 'unknown'],
] as const)(
  'classifies current operating evidence %s as %s without rounding or installation inference',
  (value, expected) => {
    const data = input(),
      acceptedResult: CalculateResponse = {
        status: 'success',
        node_results: { 'press-42': { planned_installed: 999 } },
      }
    Object.assign(fixtureValue(fixtureValue(acceptedResult.node_results)['press-42']), {
      operating_equivalent: value,
    })
    fixtureValue(data.nodes[0]).data.operating_equivalent = 123
    const objects = deriveBrowserObjects({ ...data, acceptedResult, calculationStatus: 'success' })
    expect(fixtureValue(objects[0]).operationStatus).toBe(expected)
    expect(fixtureValue(objects[1]).operationStatus).toBeNull()
    expect(filterBrowserObjects(objects, '', { status: expected }).map(row => row.id)).toEqual([
      'press-42',
    ])
  },
)

it.each(['idle', 'running', 'stale', 'error'] as const)(
  'treats retained results during lifecycle %s as unknown',
  calculationStatus => {
    const objects = deriveBrowserObjects({
      ...input(),
      calculationStatus,
      acceptedResult: {
        status: 'success',
        node_results: { 'press-42': { operating_equivalent: 2 } },
      },
    })
    expect(fixtureValue(objects[0]).operationStatus).toBe('unknown')
    expect(filterBrowserObjects(objects, '', { status: 'running' })).toEqual([])
    expect(filterBrowserObjects(objects, '', { status: 'unknown' }).map(row => row.id)).toEqual([
      'press-42',
    ])
  },
)

it('requires accepted evidence and verified limited solutions, and ignores failed results or missing rows', () => {
  const data = input(),
    node_results = { 'press-42': { operating_equivalent: 0 } }
  expect(
    fixtureValue(deriveBrowserObjects({ ...data, calculationStatus: 'success' })[0])
      .operationStatus,
  ).toBe('unknown')
  expect(
    fixtureValue(
      deriveBrowserObjects({
        ...data,
        calculationStatus: 'success',
        acceptedResult: { status: 'success', node_results: {} },
      })[0],
    ).operationStatus,
  ).toBe('unknown')
  for (const status of [
    'infeasible',
    'unbounded',
    'invalid_model',
    'solver_error',
    'limit_reached',
  ] as const) {
    expect(
      fixtureValue(
        deriveBrowserObjects({
          ...data,
          calculationStatus: 'success',
          acceptedResult: { status, node_results },
        })[0],
      ).operationStatus,
    ).toBe('unknown')
  }
  expect(
    fixtureValue(
      deriveBrowserObjects({
        ...data,
        calculationStatus: 'success',
        acceptedResult: { status: 'success', has_verified_solution: false, node_results },
      })[0],
    ).operationStatus,
  ).toBe('unknown')
  expect(
    fixtureValue(
      deriveBrowserObjects({
        ...data,
        calculationStatus: 'feasible',
        acceptedResult: { status: 'limit_reached', has_verified_solution: true, node_results },
      })[0],
    ).operationStatus,
  ).toBe('idle')
})

it('combines operation, resource, kind and query filters with AND and preserves graph/row order', () => {
  const data = input(),
    acceptedResult: CalculateResponse = {
      status: 'success',
      node_results: { 'press-42': { operating_equivalent: 1 } },
    }
  const before = structuredClone({ data, acceptedResult })
  const objects = deriveBrowserObjects({ ...data, acceptedResult, calculationStatus: 'success' })
  const rows = structuredClone(objects)
  const options = {
    kind: 'recipeNode' as const,
    resourceId: 'item:mod:ore',
    status: 'running' as const,
    sort: 'name' as const,
  }
  expect(filterBrowserObjects(objects, 'press', options).map(row => row.id)).toEqual(['press-42'])
  expect(filterBrowserObjects(objects, 'absent', options)).toEqual([])
  expect(filterBrowserObjects(objects, '', { ...options, kind: 'sourceNode' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { ...options, resourceId: 'fluid:mod:ore' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { ...options, status: 'idle' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { kind: 'sourceNode', status: 'unknown' })).toEqual([])
  expect(filterBrowserObjects(objects, '', { status: 'all' })).toEqual(objects)
  expect(objects).toEqual(rows)
  expect({ data, acceptedResult }).toEqual(before)
})
