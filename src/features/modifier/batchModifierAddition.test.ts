import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import type { RecipeNodeData } from '@/common/types/recipe'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import {
  captureModifierAdditionBatch,
  prepareModifierAdditionBatch,
  type ModifierAdditionAction,
  type ModifierAdditionBatchInput,
} from './batchModifierAddition'
import { runModifierPipeline } from './modifier.pipeline'

const action: ModifierAdditionAction = {
  modifierId: 'time_multiplier',
  state: { multiplier: 2 },
  position: 'end',
}
/**
 * Create the four-second recipe used to compare batch modifier results.
 * @returns A fresh recipe fixture.
 */
const recipe = (): RecipeNodeData => ({
  recipe_id: 'recipe',
  machine_name: 'Machine',
  system: 'custom',
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  duration_seconds: 4,
  inputs: [
    {
      portId: 'ore',
      category: 'item',
      id: 'ore',
      amount: 2,
      unit: [{ baseUnitId: 'item', exponent: 1 }],
    },
  ],
  outputs: [
    {
      portId: 'plate',
      category: 'item',
      id: 'plate',
      amount: 1,
      unit: [{ baseUnitId: 'item', exponent: 1 }],
    },
  ],
  metadata: {},
})
/**
 * Build a selection containing two recipe nodes and their connecting edge.
 * @returns Batch modifier arguments for the selected graph.
 */
const input = (): ModifierAdditionBatchInput => ({
  nodes: ['a', 'b'].map(id => ({
    id,
    type: 'recipeNode',
    selected: true,
    position: { x: 0, y: 0 },
    data: {},
  })),
  edges: [{ id: 'edge', source: 'a', target: 'b', selected: true }],
  recipes: { a: recipe(), b: recipe() },
  environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
})
it('reviews mixed selections and skips existing rules even when multiple placements are allowed', () => {
  const value = input()
  value.nodes.push({
    id: 'source',
    type: 'sourceNode',
    selected: true,
    position: { x: 0, y: 0 },
    data: {},
  })
  fixtureValue(value.recipes.b).active_modifiers = [
    { instance_id: 'existing', definition_id: 'time_multiplier', uiState: { multiplier: 3 } },
  ]
  const before = structuredClone(value),
    preview = captureModifierAdditionBatch(value, action)
  expect(preview.targets.map(target => target.nodeId)).toEqual(['a'])
  expect(preview.skipped).toEqual([
    { nodeId: 'b', reason: 'alreadyPresent' },
    { nodeId: 'source', reason: 'notRecipe' },
  ])
  expect(preview.selectedEdgeIds).toEqual(['edge'])
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  expect(Object.keys(result.recipes)).toEqual(['a'])
  expect(
    runModifierPipeline(fixtureValue(result.recipes.a), value.environment).duration_seconds,
  ).toBe(8)
  expect(value).toEqual(before)
})

it('reports incompatible types and mandatory existing defaults as exclusions', () => {
  const value = input()
  value.recipes.b = {
    ...recipe(),
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 32 },
  }
  const preview = captureModifierAdditionBatch(value, {
    modifierId: 'gt_overclocker',
    state: {},
    position: 'end',
  })
  expect(preview.skipped).toEqual([
    { nodeId: 'a', reason: 'incompatible' },
    { nodeId: 'b', reason: 'alreadyPresent' },
  ])
  expect(prepareModifierAdditionBatch(preview, value)).toMatchObject({
    ok: false,
    reason: 'invalid',
  })
})

it('uses explicit start/end positions without repairing dependencies or ordering', () => {
  const value = input()
  value.nodes = value.nodes.slice(0, 1)
  value.recipes.a = {
    ...recipe(),
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 32 },
  }
  const insert: ModifierAdditionAction = {
    modifierId: 'gt_parallel',
    state: { parallelLimit: '4' },
    position: 'end',
  }
  expect(() => captureModifierAdditionBatch(value, insert)).toThrow(
    'Machine (a): Invalid modifier addition: gt_overclocker must run after gt_parallel',
  )
  const preview = captureModifierAdditionBatch(value, { ...insert, position: 'start' })
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  expect(
    fixtureValue(result.recipes.a).active_modifiers?.map(instance => instance.definition_id),
  ).toEqual(['gt_parallel', 'gt_overclocker'])
  expect(fixtureValue(result.recipes.a).inputs).toEqual(value.recipes.a.inputs)
})

it.each(['constructor', 'toString', '__proto__'])(
  'rejects inherited registry name %s even before any node is selected',
  modifierId => {
    expect(() =>
      captureModifierAdditionBatch({ ...input(), nodes: [] }, { ...action, modifierId }),
    ).toThrow(`Unknown modifier: ${modifierId}`)
  },
)

it('rejects unknown definitions, invalid originals and invalid candidates atomically with node identity', () => {
  expect(() => captureModifierAdditionBatch(input(), { ...action, modifierId: 'missing' })).toThrow(
    'Unknown modifier',
  )
  const value = input(),
    before = structuredClone(value)
  expect(() =>
    captureModifierAdditionBatch(value, { ...action, state: { multiplier: -1 } }),
  ).toThrow('Machine (a): Invalid modifier addition')
  expect(value).toEqual(before)
  fixtureValue(value.recipes.b).duration_seconds = -1
  expect(() => captureModifierAdditionBatch(value, action)).toThrow(
    'Machine (b): Invalid original recipe',
  )
})

it('creates deterministic independent instances and preserves existing port and modifier identities', () => {
  const value = input()
  fixtureValue(value.recipes.a).active_modifiers = [
    {
      instance_id: 'batch:time_multiplier:0',
      definition_id: 'chance_output',
      uiState: { probability: 1 },
    },
  ]
  const preview = captureModifierAdditionBatch(value, action)
  expect(captureModifierAdditionBatch(value, action)).toEqual(preview)
  expect(fixtureValue(preview.targets[0]).instanceId).toBe('batch:time_multiplier:1')
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  expect(fixtureValue(result.recipes.a).active_modifiers?.[0]).toEqual(
    fixtureValue(fixtureValue(value.recipes.a).active_modifiers)[0],
  )
  expect(fixtureValue(result.recipes.a).active_modifiers?.[0]).not.toBe(
    fixtureValue(fixtureValue(value.recipes.a).active_modifiers)[0],
  )
  const additions = ['a', 'b'].map(nodeId => {
    const target = fixtureValue(preview.targets.find(target => target.nodeId === nodeId))
    const expectedId = nodeId === 'a' ? 'batch:time_multiplier:1' : 'batch:time_multiplier:0'
    expect(target.instanceId).toBe(expectedId)
    const recipe = fixtureValue(result.recipes[nodeId])
    const addition = fixtureValue(
      recipe.active_modifiers?.find(modifier => modifier.instance_id === expectedId),
    )
    expect(addition.instance_id).toBe(expectedId)
    expect(addition.definition_id).toBe('time_multiplier')
    expect(addition.uiState).toEqual({ multiplier: 2 })
    return addition
  })
  const first = fixtureValue(additions[0])
  const second = fixtureValue(additions[1])
  expect(first).not.toBe(second)
  expect(first.uiState).not.toBe(second.uiState)
  expect(
    runModifierPipeline(fixtureValue(result.recipes.a)).final_ports.map(item => item.port.portId),
  ).toEqual(['ore', 'plate'])
})

it('accepts a structurally valid stopped machine instead of treating eligibility as a schema error', () => {
  const value = input()
  value.nodes = value.nodes.slice(0, 1)
  value.recipes.a = {
    ...recipe(),
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 2048 },
  }
  const preview = captureModifierAdditionBatch(value, {
    modifierId: 'gt_parallel',
    state: { parallelLimit: '4' },
    position: 'start',
  })
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  const payload = runModifierPipeline(fixtureValue(result.recipes.a), value.environment)
  expect(payload.eligibility.eligible).toBe(false)
  expect(payload.trace).toHaveLength(2)
})

it('ignores labels, results and unrelated recipe changes while preserving fresh unrelated fields', () => {
  const value = input(),
    preview = captureModifierAdditionBatch(value, action)
  fixtureValue(value.nodes[0]).position.x = 200
  fixtureValue(value.nodes[0]).data.label = 'Renamed'
  fixtureValue(value.recipes.a).machine_name = 'New name'
  fixtureValue(value.recipes.a).machines_actual = 42
  fixtureValue(value.recipes.a)._computed = runModifierPipeline(fixtureValue(value.recipes.a))
  value.recipes.unselected = { ...recipe(), duration_seconds: 99 }
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  expect(fixtureValue(result.recipes.a).machine_name).toBe('New name')
  expect(fixtureValue(result.recipes.a).machines_actual).toBe(42)
  expect(result.recipes.unselected).toBeUndefined()
})

it('refuses changed selection, original rules, quantities and unit environment', () => {
  const value = input(),
    preview = captureModifierAdditionBatch(value, action)
  for (const mutate of [
    (next: ModifierAdditionBatchInput) => {
      fixtureValue(next.nodes[0]).selected = false
    },
    (next: ModifierAdditionBatchInput) => {
      fixtureValue(next.edges[0]).selected = false
    },
    (next: ModifierAdditionBatchInput) => {
      fixtureValue(fixtureValue(next.recipes.a).inputs[0]).amount = 8
    },
    (next: ModifierAdditionBatchInput) => {
      fixtureValue(fixtureValue(next.recipes.a).inputs[0]).unit = [{ baseUnitId: 'g', exponent: 1 }]
    },
    (next: ModifierAdditionBatchInput) => {
      next.environment.ticksPerSecond = 40
    },
    (next: ModifierAdditionBatchInput) => {
      fixtureValue(next.recipes.a).active_modifiers = [
        { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0.5 } },
      ]
    },
  ]) {
    const next = structuredClone(value)
    mutate(next)
    expect(prepareModifierAdditionBatch(preview, next)).toMatchObject({
      ok: false,
      reason: 'stale',
    })
  }
})

it('requires resolved original units rather than silently applying a different registry default', () => {
  const value = input()
  delete fixtureValue(fixtureValue(value.recipes.a).inputs[0]).unit
  expect(() => captureModifierAdditionBatch(value, action)).toThrow(
    'Machine (a): Original recipe requires explicit port units',
  )
})

it('detaches the reviewed action from subsequent edits to the requested settings', () => {
  const value = input(),
    requested = structuredClone(action)
  const preview = captureModifierAdditionBatch(value, requested)
  requested.state.multiplier = 9
  expect(preview.action.state.multiplier).toBe(2)
  const result = prepareModifierAdditionBatch(preview, value)
  if (!result.ok) throw new Error(result.message)
  expect(runModifierPipeline(fixtureValue(result.recipes.a)).duration_seconds).toBe(8)
})
