import { gtElectricRecipeType } from '@/data/recipeTypes/gtElectric'
import { gtEuPerTick } from '@/data/recipeTypes/gtUnits'
import { UnitSystem } from '@/common/units/UnitSystem'
import type { Resource } from '@/common/types/resource'
import type { SourceNodeData } from '@/common/types/recipe'
import { normalizeEndpointData, normalizeEndpointPorts } from './recipe.endpointNorm'
import { graphPorts } from '@/features/calculation/graphPorts'
import { beforeEach, expect, it } from 'vitest'
import { serializeRecipes, useRecipeStore } from './recipe.store'
import { fixtureValue } from '../../../fixtures/assertions'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import {
  captureModifierAdditionBatch,
  prepareModifierAdditionBatch,
} from '@/features/modifier/batchModifierAddition'

beforeEach(() => {
  useRecipeStore.setState({ recipes: {} })
  useSettingsStore.getState().setEnvironment(DEFAULT_UNIT_SNAPSHOT)
})

it('returns the stored normalized recipe without mutating the submitted draft', () => {
  const draft = {
    recipe_id: 'saved',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 2,
    inputs: [{ category: 'item', id: 'ore', amount: 4 }],
    outputs: [],
    metadata: {},
  }
  const before = structuredClone(draft)
  const saved = useRecipeStore.getState().setRecipe('saved', draft)
  expect(saved).toBe(useRecipeStore.getState().recipes.saved)
  expect(saved).not.toBe(draft)
  expect(saved.base_inputs).toMatchObject([{ unit: [{ baseUnitId: 'item', exponent: 1 }] }])
  expect(saved.base_inputs?.[0]?.portId).toBeTypeOf('string')
  expect(saved._computed?.recipe_inputs).toEqual([expect.objectContaining({ amount: 2 })])
  expect(draft).toEqual(before)
})

it('serializes captured recipes with public dump rules while preserving the captured owner', () => {
  const stored = useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    duration_seconds: 2,
    inputs: [{ category: 'item', id: 'ore', amount: 4 }],
    outputs: [{ category: 'item', id: 'plate', amount: 2 }],
    metadata: { note: 'Keep', _calculated_preview: { temporary: true } },
  })
  const fallback = { ...stored, base_inputs: undefined, base_outputs: undefined }
  const recipes = {
    r: { ...stored, inputs: [{ category: 'item', id: 'derived', amount: 99 }], outputs: [] },
    fallback,
  }
  const before = structuredClone(recipes)
  useRecipeStore.setState({ recipes })
  const serialized = serializeRecipes(recipes)
  const serializedRecipe = fixtureValue(serialized.r)
  const serializedFallback = fixtureValue(serialized.fallback)
  expect(serialized).toEqual(useRecipeStore.getState().dumpAll())
  expect(serializedRecipe.inputs).toEqual(stored.base_inputs)
  expect(serializedRecipe.outputs).toEqual(stored.base_outputs)
  expect(serializedFallback.inputs).toEqual(fallback.inputs)
  expect(serializedFallback.outputs).toEqual(fallback.outputs)
  expect(serializedRecipe).not.toHaveProperty('_computed')
  expect(serializedRecipe.metadata).toEqual({ note: 'Keep' })
  expect(serializedRecipe).not.toBe(recipes.r)
  expect(serializedRecipe.metadata).not.toBe(recipes.r.metadata)
  expect(recipes).toEqual(before)
})

it.each(['temporary', 'constructor'])('reports a synchronous subscriber removing recipe %s', id => {
  const store = useRecipeStore.getState()
  const unsubscribe = useRecipeStore.subscribe(state => {
    if (Object.hasOwn(state.recipes, id)) store.removeRecipe(id)
  })
  try {
    expect(() =>
      store.setRecipe(id, {
        recipe_id: id,
        machine_name: 'Temporary',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      }),
    ).toThrow(`Recipe removed during write: ${id}`)
  } finally {
    unsubscribe()
  }
})

it('adds a modifier to a real GT store snapshot without changing its authoritative ports', () => {
  const store = useRecipeStore.getState()
  store.setRecipe('gt', {
    recipe_id: 'gt',
    machine_name: 'GT machine',
    system: 'gregtech',
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 32 },
    duration_seconds: 4,
    inputs: [{ category: 'item', id: 'ore', amount: 2 }],
    outputs: [{ category: 'item', id: 'plate', amount: 1 }],
    metadata: {},
  })
  const recipes = store.dumpAll()
  const input = {
    nodes: [
      { id: 'gt', type: 'recipeNode' as const, selected: true, position: { x: 0, y: 0 }, data: {} },
    ],
    edges: [],
    recipes,
    environment: useSettingsStore.getState().units,
  }
  const original = fixtureValue(recipes.gt)
  const expectedPorts = structuredClone({
    base_inputs: fixtureValue(original.base_inputs),
    base_utility_inputs: fixtureValue(original.base_utility_inputs),
  })
  const preview = captureModifierAdditionBatch(input, {
    modifierId: 'gt_parallel',
    state: { parallelLimit: '4' },
    position: 'start',
  })
  const result = prepareModifierAdditionBatch(preview, input)
  if (!result.ok) throw new Error(result.message)
  const prepared = fixtureValue(result.recipes.gt)
  expect(prepared.base_inputs).toEqual(expectedPorts.base_inputs)
  expect(prepared.base_utility_inputs).toEqual(expectedPorts.base_utility_inputs)
  store.setRecipe('gt', prepared)
  expect(store.getPayload('gt')?.eligibility.eligible).toBe(true)
  expect(store.getPayload('gt')?.trace.map(step => step.definitionId)).toEqual([
    'gt_parallel',
    'gt_overclocker',
  ])
  const written = fixtureValue(store.dumpAll().gt)
  expect(written.base_inputs).toEqual(expectedPorts.base_inputs)
  expect(written.base_utility_inputs).toEqual(expectedPorts.base_utility_inputs)
})

it('normalizes endpoint units using registry defaults while preserving explicit units', () => {
  const registry = useGlobalResourceTable.getState()
  const previous = structuredClone({
    categories: registry.categories,
    overrides: registry.overrides,
    entries: registry.entries,
  })
  try {
    registry.addCategory({
      id: 'mass',
      displayName: 'Mass',
      base_unit: 'g',
      themeColor: 'gray',
      preferred_time_base: 'rate_per_sec',
    })
    registry.setOverride('mass:ore', { unit_override: 'kg' })
    const ports = normalizeEndpointPorts({
      ports: [
        { category: 'mass', id: 'ore', amount: 2 },
        { category: 'mass', id: 'dust', amount: 3 },
        { category: 'mass', id: 'ore', amount: 4, unit: [{ baseUnitId: 'g', exponent: 1 }] },
      ],
    })
    expect(ports.map(port => port.unit)).toEqual([
      [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
      [{ baseUnitId: 'g', exponent: 1 }],
      [{ baseUnitId: 'g', exponent: 1 }],
    ])
    expect(ports.map(port => port.amount)).toEqual([2, 3, 4])
  } finally {
    useGlobalResourceTable.getState().restore(previous)
  }
})

it('invalidates cached recipes and subscribed previews when TPS changes', () => {
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 4,
    inputs: [{ category: 'energy', id: 'gt_eu', amount: 32, time_base: 'rate_per_tick' }],
    outputs: [],
    metadata: {},
  })
  const before = useRecipeStore.getState().getPayload('r')
  if (before === null) throw new Error('Expected recipe r payload')
  expect(fixtureValue(before.recipe_inputs[0]).amount).toBe(640)
  useSettingsStore.getState().setTps(40)
  const after = useRecipeStore.getState().getPayload('r')
  if (after === null) throw new Error('Expected recipe r payload')
  expect(fixtureValue(after.recipe_inputs[0]).amount).toBe(1280)
  expect(after.cache_key).not.toBe(before.cache_key)
  expect(fixtureValue(useRecipeStore.getState().dumpAll().r)._computed).toBeUndefined()
})

it('resolves registered custom categories into units without filtering their rates', () => {
  useGlobalResourceTable.getState().addCategory({
    id: 'service',
    displayName: 'Service',
    base_unit: 'custom-unit',
    themeColor: '#fff',
    preferred_time_base: 'per_cycle',
  })
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Service',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 2,
    inputs: [],
    outputs: [{ category: 'service', id: 'work', amount: 4 }],
    metadata: {},
  })
  const payload = useRecipeStore.getState().getPayload('r')
  if (payload === null) throw new Error('Expected recipe r payload')
  expect(payload.eligibility.eligible).toBe(true)
  expect(fixtureValue(payload.recipe_outputs[0]).amount).toBe(2)
  expect(fixtureValue(payload.recipe_outputs[0]).unit).toEqual([
    { baseUnitId: 'legacy:custom-unit', exponent: 1 },
  ])
})

it('rejects invalid TPS updates atomically', () => {
  const before = useSettingsStore.getState().units
  expect(() => useSettingsStore.getState().setTps(NaN)).toThrow()
  expect(useSettingsStore.getState().units).toBe(before)
})

it('updates display prefixes without recompiling physical rates or changing the model cache key', () => {
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Fluid',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 4,
    inputs: [],
    outputs: [
      {
        category: 'fluid',
        id: 'water',
        amount: 2,
        portId: 'water',
        unit: [{ baseUnitId: 'L', exponent: 1 }],
      },
    ],
    metadata: {},
  })
  const before = useRecipeStore.getState().getPayload('r')
  if (before === null) throw new Error('Expected recipe r payload')
  const output = fixtureValue(fixtureValue(useRecipeStore.getState().recipes.r).base_outputs)[0]
  useRecipeStore.getState().updateRecipe('r', {
    base_outputs: [
      {
        ...fixtureValue(output),
        displayUnit: [
          { baseUnitId: 'L', prefixId: 'milli', exponent: 1 },
          { baseUnitId: 's', exponent: -1 },
        ],
      },
    ],
  })
  const after = useRecipeStore.getState().getPayload('r')
  if (after === null) throw new Error('Expected recipe r payload')
  expect(after.cache_key).toBe(before.cache_key)
  expect(after.trace).toBe(before.trace)
  expect(fixtureValue(after.recipe_outputs[0]).amount).toBe(0.5)
  expect(fixtureValue(fixtureValue(after.recipe_outputs[0]).displayUnit?.[0]).prefixId).toBe(
    'milli',
  )
})

it('captures a custom category’s declared unit on endpoint creation', () => {
  useGlobalResourceTable.getState().addCategory({
    id: 'mass',
    displayName: 'Mass',
    base_unit: 'g',
    themeColor: '#fff',
    preferred_time_base: 'rate_per_sec',
  })
  const data = normalizeEndpointData<SourceNodeData>({
    ports: [{ category: 'mass', id: 'powder', amount: 0.25 }],
  })
  expect(fixtureValue(data.ports[0]).unit).toEqual([{ baseUnitId: 'g', exponent: 1 }])
  const ports = graphPorts(
    [{ id: 'source', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data }],
    {},
    useSettingsStore.getState().units,
  )
  expect(fixtureValue(ports[0]).port.amount).toBe(0.25)
})

it('retains ambiguous endpoint draft text without resolving a colliding resource unit', () => {
  const ports = normalizeEndpointPorts({
    ports: [{ category: 'item:custom', id: 'ore', amount: 1 }],
  })
  expect(ports[0]).toMatchObject({ category: 'item:custom', id: 'ore' })
  expect(fixtureValue(ports[0]).unit).toBeUndefined()
})

it('preserves persisted integer hatch amperage range and rejects fractional amperage', () => {
  const parse = gtElectricRecipeType.traits?.energyHatches?.parse
  if (!parse) throw new Error('Expected energy hatch validation')
  const hatches = [{ tier: 'LV', amps: Number.MAX_SAFE_INTEGER + 1 }]
  expect(parse(hatches)).toEqual(hatches)
  expect(() => parse([{ tier: 'LV', amps: 1.5 }])).toThrow()
})

// These helpers consume utility declarations before the pipeline normalizes rates.
it('reports zero GT demand when there is no GT utility port', () => {
  const units = new UnitSystem(DEFAULT_UNIT_SNAPSHOT)
  expect(gtEuPerTick([], 4, units)).toBe(0)
  expect(
    gtEuPerTick(
      [
        { category: 'energy', id: 'gt_eu', amount: 32 },
        { category: 'energy', id: 'thermal_rf', amount: 80, utility_type: 'energy:thermal_rf' },
      ],
      4,
      units,
    ),
  ).toBe(0)
})

it.each([20, 40])('defaults a bare GT utility declaration to EU/tick at %s TPS', ticksPerSecond => {
  const units = new UnitSystem({ ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond })
  const ports: Resource[] = [
    { category: 'energy', id: 'gt_eu', amount: 32, utility_type: 'energy:gt_eu' },
  ]
  const before = structuredClone(ports)
  expect(gtEuPerTick(ports, 1, units)).toBe(32)
  expect(gtEuPerTick(ports, 4, units)).toBe(32)
  expect(ports).toEqual(before)
})

it.each<{ name: string; port: Resource }>([
  {
    name: 'explicit ticks',
    port: { category: 'energy', id: 'gt_eu', amount: 32, time_base: 'rate_per_tick' },
  },
  {
    name: 'seconds',
    port: { category: 'energy', id: 'gt_eu', amount: 1280, time_base: 'rate_per_sec' },
  },
  {
    name: 'cycles',
    port: { category: 'energy', id: 'gt_eu', amount: 5120, time_base: 'per_cycle' },
  },
  {
    name: 'prefixed EU',
    port: {
      category: 'energy',
      id: 'gt_eu',
      amount: 0.032,
      unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
    },
  },
  {
    name: 'native EU/s',
    port: {
      category: 'energy',
      id: 'gt_eu',
      amount: 1280,
      unit: [
        { baseUnitId: 'EU', exponent: 1 },
        { baseUnitId: 's', exponent: -1 },
      ],
    },
  },
])('converts $name to the same GT power in the captured environment', ({ port }) => {
  const units = new UnitSystem({ ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond: 40 })
  const resources: Resource[] = [
    { category: 'energy', id: 'thermal_rf', amount: 999, utility_type: 'energy:thermal_rf' },
    { ...port, utility_type: 'energy:gt_eu' },
  ]
  expect(gtEuPerTick(resources, 4, units)).toBeCloseTo(32)
})
