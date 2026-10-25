import { afterEach, describe, expect, it } from 'vitest'
import type { RecipeNodeData } from '@/common/types/recipe'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { modifierRegistry } from './modifier.registry'
import { runModifierPipeline, flattenForBackend, computationKey } from './modifier.pipeline'
import { ensureRecipeDataShape } from './modifier.normalize'
import { changeRecipeType } from './recipeTypeTransition'
import { captureRecipeTypeUtilityOverrides } from './recipeTypeUtilities'
import { recipeTypeRegistry } from '@/data/recipeTypes'
import type { RecipeModifierDefinition } from './modifier.types'

const recipe: RecipeNodeData = {
  recipe_id: 'r', machine_name: 'Machine', system: 'custom', recipe_type_id: 'custom_generic', recipe_type_parameters: {}, duration_seconds: 4,
  inputs: [{ category: 'item', id: 'ore', amount: 2 }], outputs: [{ category: 'item', id: 'plate', amount: 1 }], metadata: {},
}
const gt: RecipeNodeData = { ...recipe, system: 'gregtech', recipe_type_id: 'gt_electric', recipe_type_parameters: { eu_per_tick: 32 }, metadata: {}, recipe_type_configuration: { energyHatches: [{ tier: 'HV', amps: 1 }] } }

describe('recipeType parameter and utility ownership', () => {
  it.each([
    { id: 'other' }, { category: 'item' }, { routing_mode: 'wired' },
    { is_utility: false }, { utility_type: 'fluid:water' }, { scaling: 'per_installed_machine' },
    { probability: 0.5 }, { consumable: false }, { routing_locked: false },
  ])('rejects structural overrides of a fixed port: %j', patch => {
    const shaped = ensureRecipeDataShape(gt)
    expect(() => ensureRecipeDataShape({ ...shaped, recipe_type_utility_overrides: { 'utility-gt_energy': patch } } as RecipeNodeData)).toThrow('Fixed recipe type port field')
    expect(() => captureRecipeTypeUtilityOverrides({ ...shaped, base_utility_inputs: [{ ...shaped.base_utility_inputs![0], ...patch }] } as RecipeNodeData)).toThrow('Fixed recipe type port field')
  })

  it('rejects duplicated or reversed type-owned ports and injected port identities', () => {
    const shaped = ensureRecipeDataShape(gt)
    const port = shaped.base_utility_inputs![0]
    expect(() => ensureRecipeDataShape({ ...shaped, base_utility_inputs: [port, { ...port, portId: 'duplicate' }] })).toThrow('Duplicate or misplaced')
    expect(() => ensureRecipeDataShape({ ...shaped, base_utility_outputs: [port] })).toThrow('Duplicate or misplaced')
    expect(() => runModifierPipeline({ ...shaped, base_utility_inputs: [], base_outputs: [port] })).toThrow('Misplaced')
    expect(() => runModifierPipeline({ ...shaped, base_inputs: [{ ...port, is_utility: false }] })).toThrow('Misplaced')
    expect(() => runModifierPipeline({ ...shaped, base_outputs: [...shaped.base_outputs!, port] })).toThrow('Misplaced')
    expect(() => runModifierPipeline({ ...shaped, base_utility_outputs: [{ ...port, _uid: undefined }] })).toThrow('Duplicate or misplaced')
    expect(() => ensureRecipeDataShape(Object.assign({}, shaped, { recipe_type_utility_overrides: { 'utility-gt_energy': { portId: 'injected' } } }))).toThrow('Fixed recipe type port field')
  })

  it.each([{ energyHatches: null }, { energyHatches: [{ tier: 'unknown', amps: 1 }] }, { energyHatches: [{ tier: 'LV', amps: -1 }] }, { energyHatches: [{ tier: 'LV', amps: 1.5 }] }, { unexpected: true }])('validates configuration through its owning type: %j', recipe_type_configuration => {
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_configuration })).toThrow()
  })

  it('keeps explicit material energy independent from type eligibility and fixed utility structure', () => {
    const generic = runModifierPipeline({ ...recipe, inputs: [{ category: 'energy', id: 'gt_eu', amount: 32, time_base: 'rate_per_tick' }] })
    expect(generic.recipe_inputs[0].amount).toBe(640)
    expect(generic.utility_inputs).toEqual([])
    expect(generic.trace).toEqual([])
    expect(() => runModifierPipeline({ ...recipe, active_modifiers: [{ instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} }] })).toThrow('Incompatible')
  })

  it('rejects undeclared parameters instead of migrating development-era fields', () => {
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_parameters: { eu_per_tick: 32, can_overclock: false, base_voltage: 'EV' } })).toThrow()
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_id: undefined })).toThrow('Unknown recipe type')
  })

  it('includes type definition versions in computation identity', () => {
    const shaped = ensureRecipeDataShape(recipe)
    const before = computationKey(shaped, DEFAULT_UNIT_SNAPSHOT)
    const definition = recipeTypeRegistry.custom_generic
    const original = definition.version
    try {
      definition.version++
      expect(computationKey(shaped, DEFAULT_UNIT_SNAPSHOT)).not.toBe(before)
    } finally { definition.version = original }
  })
  it('keeps metadata separate from declared type parameters', () => {
    const input: RecipeNodeData = { ...gt, metadata: { eu_per_tick: 999, note: 'keep' } }
    const shaped = ensureRecipeDataShape(input)
    expect(shaped.recipe_type_parameters).toEqual({ eu_per_tick: 32 })
    expect(shaped.metadata).toEqual({ eu_per_tick: 999, note: 'keep' })
    expect(shaped).not.toHaveProperty('recipe_type_version')
    expect(ensureRecipeDataShape(shaped)).toEqual(shaped)
    expect(input.metadata.eu_per_tick).toBe(999)
    expect(runModifierPipeline(shaped).utility_inputs).toEqual(runModifierPipeline(input).utility_inputs)
  })

  it('rebuilds generated amounts from changed parameters while preserving explicit edits and port identities', () => {
    const shaped = ensureRecipeDataShape(gt)
    const changed = ensureRecipeDataShape({ ...shaped, recipe_type_parameters: { eu_per_tick: 64 } })
    expect(changed.base_utility_inputs![0].amount).toBe(64)
    expect(changed.base_utility_inputs![0].portId).toBe(shaped.base_utility_inputs![0].portId)
    const edited = captureRecipeTypeUtilityOverrides({ ...shaped, base_utility_inputs: [{ ...shaped.base_utility_inputs![0], amount: 48 }] })
    const restored = ensureRecipeDataShape({ ...edited, recipe_type_parameters: { eu_per_tick: 64 } })
    expect(restored.base_utility_inputs![0].amount).toBe(48)
    expect(restored.recipe_type_utility_overrides?.['utility-gt_energy']).toEqual({ amount: 48 })
  })

  it('rejects unknown identities, versions and invalid extension fields', () => {
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_id: 'missing' })).toThrow('Unknown recipe type')
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_parameters: { eu_per_tick: -1 } })).toThrow()
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_parameters: { misspelled: 32 } })).toThrow()
  })

  it('switches through one transition while preserving materials and user-added utilities', () => {
    const source = ensureRecipeDataShape({ ...gt, base_utility_inputs: [
      { category: 'fluid', id: 'steam', amount: 2, portId: 'steam', _uid: 'custom-steam', is_utility: true },
    ] })
    const changed = changeRecipeType(source, 'fluid_networked')
    expect(changed.recipe_type_parameters).toEqual({})
    expect(changed.recipe_type_utility_overrides).toEqual({})
    expect(changed.base_inputs).toEqual(source.base_inputs)
    expect(changed.base_utility_inputs?.map(port => port.id)).toEqual(['water', 'steam'])
    expect(changed.active_modifiers).toEqual([])
    expect(changeRecipeType(source, 'gt_electric')).toEqual(source)
  })

  it('accepts a newly registered parameterized recipeType without generic recipe changes', () => {
    recipeTypeRegistry.test_recipeType = {
      id: 'test_recipeType', version: 1, name: 'Test', default_modifiers: [],
      parseParameters: input => {
        if (typeof input.coolant !== 'number' || input.coolant < 0) throw new Error('Invalid coolant')
        return { coolant: input.coolant }
      },
      fixed_utilities: { coolant: { type: 'fluid:water', parameter_key: 'coolant', editable_fields: ['amount'], routing_mode: 'wired', time_base: 'rate_per_sec' } },
    }
    try {
      const result = runModifierPipeline({ ...recipe, recipe_type_id: 'test_recipeType', recipe_type_parameters: { coolant: 7 } })
      expect(result.utility_inputs[0].amount).toBe(7)
      expect(result.utility_inputs[0].id).toBe('water')
    } finally { delete recipeTypeRegistry.test_recipeType }
  })
})
const modifier = (id: string, definition: Partial<RecipeModifierDefinition> = {}): RecipeModifierDefinition => ({ id, name: id, apiVersion: 2, version: 1, ui_schema: [], evaluate: () => ({}), ...definition })
afterEach(() => { delete modifierRegistry.dynamic; delete modifierRegistry.bad; delete modifierRegistry.extra })

describe('deterministic Context → Effect compilation', () => {
  it('returns identical snapshots including identities and trace', () => {
    expect(runModifierPipeline(gt)).toEqual(runModifierPipeline(gt))
    expect(gt.inputs[0].portId).toBeUndefined()
  })
  it('parallel configuration affects subsequent overclocking and rejects the reverse order', () => {
    const instances = [
      { instance_id: 'p', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } },
      { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} },
    ]
    const parallel = runModifierPipeline({ ...gt, active_modifiers: instances })
    const single = runModifierPipeline(gt)
    expect(parallel.actual_parallel).toBe(4)
    expect(parallel.duration_seconds).toBe(2)
    expect(single.duration_seconds).toBe(1)
    expect(() => runModifierPipeline({ ...gt, active_modifiers: [...instances].reverse() })).toThrow('must run after')
  })
  it('exposes stopped eligibility without erasing material output evidence', () => {
    const stopped = runModifierPipeline({ ...gt, recipe_type_configuration: { energyHatches: [{ tier: 'ULV', amps: 1 }] } })
    expect(stopped.eligibility.eligible).toBe(false)
    expect(stopped.eligibility.reasons[0]).toContain('供电不足')
    expect(stopped.recipe_outputs[0].amount).toBeGreaterThan(0)
  })
  it('accepts legitimate energy-consuming facilities without ordinary material outputs', () => {
    const result = runModifierPipeline({ ...gt, outputs: [] })
    expect(result.eligibility.eligible).toBe(true)
    expect(result.utility_inputs[0].amount).toBeGreaterThan(0)
  })
  it('preserves custom resource categories and applies probability once', () => {
    const result = runModifierPipeline({ ...recipe, outputs: [{ category: 'custom', id: 'service', amount: 8, probability: 0.25, unit: [{ baseUnitId: 'item', exponent: 1 }] }] })
    expect(flattenForBackend(result).outputs).toEqual({ 'custom:service': 0.5 })
  })
  it('tracks deterministic dynamic ports and removals', () => {
    modifierRegistry.dynamic = modifier('dynamic', { evaluate: (ctx) => ({ recipeOutputs: [{ category: 'item', id: 'waste', amount: 1, portId: `dynamic:${ctx.instanceId}:waste` }] }) })
    const data = { ...recipe, active_modifiers: [{ instance_id: 'dyn', definition_id: 'dynamic', uiState: {} }] }
    const result = runModifierPipeline(data)
    expect(result.trace[0].addedPorts).toEqual(['dynamic:dyn:waste'])
    expect(result.trace[0].removedPorts).toEqual(['output:0'])
    expect(result.final_ports.some(({ port }) => port.portId === 'dynamic:dyn:waste')).toBe(true)
    expect(result).toEqual(runModifierPipeline(data))
  })
  it('rejects unknown, incompatible and over-placed plugins rather than silently filtering them', () => {
    expect(() => runModifierPipeline({ ...recipe, active_modifiers: [{ instance_id: 'x', definition_id: 'missing', uiState: {} }] })).toThrow('Unknown modifier')
    expect(() => runModifierPipeline({ ...recipe, active_modifiers: [{ instance_id: 'x', definition_id: 'gt_parallel', uiState: {} }] })).toThrow('Incompatible')
    expect(() => runModifierPipeline({ ...gt, active_modifiers: [1, 2].map((i) => ({ instance_id: String(i), definition_id: 'gt_parallel', uiState: {} })) })).toThrow('Too many')
  })
  it('validates dependencies, effect ports and immutable contexts', () => {
    modifierRegistry.bad = modifier('bad', { requires: ['time_multiplier'] })
    const active_modifiers = [{ instance_id: 'b', definition_id: 'bad', uiState: {} }]
    expect(() => runModifierPipeline({ ...recipe, active_modifiers })).toThrow('requires')
    modifierRegistry.bad = modifier('bad', { evaluate: () => ({ recipeOutputs: [{ category: 'item', id: 'waste', amount: 1 }] }) })
    expect(() => runModifierPipeline({ ...recipe, active_modifiers })).toThrow('persistent identity')
    modifierRegistry.bad = modifier('bad', { evaluate: () => ({ recipeOutputs: [{ category: 'item', id: 'waste', amount: 1, portId: 'unscoped' }] }) })
    expect(() => runModifierPipeline({ ...recipe, active_modifiers })).toThrow('stable-local-key')
    modifierRegistry.bad = modifier('bad', { evaluate: (ctx) => { Object.assign(ctx.recipeInputs[0], { amount: 7 }); return {} } })
    expect(() => runModifierPipeline({ ...recipe, active_modifiers })).toThrow()
    expect(recipe.inputs[0].amount).toBe(2)
  })
  it('separates per-slot and per-machine catalyst occupancy during parallel scaling', () => {
    const result = runModifierPipeline({ ...gt, inputs: [
      { category: 'item', id: 'tool', portId: 'tool', amount: 2, consumable: false, scaling: 'per_parallel_slot' },
      { category: 'item', id: 'chassis', portId: 'chassis', amount: 1, consumable: false, scaling: 'per_installed_machine' },
    ], active_modifiers: [{ instance_id: 'p', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } }] })
    expect(result.bom_occupancy.map((o) => [o.basis, o.amount])).toEqual([['per_parallel_slot', 8], ['per_installed_machine', 1]])
    expect(result.recipe_inputs.every((p) => p.amount === 0)).toBe(true)
  })
  it('does not resurrect explicitly deleted material ports or merge repeated utility resources', () => {
    expect(ensureRecipeDataShape({ ...recipe, base_inputs: [] }).base_inputs).toEqual([])
    const data = ensureRecipeDataShape({ ...gt, base_utility_inputs: [
      { category: 'energy', id: 'gt_eu', amount: 32, _uid: 'utility-gt_energy', portId: 'power', utility_type: 'energy:gt_eu' },
      { category: 'energy', id: 'gt_eu', amount: 7, portId: 'separate' },
    ] })
    expect(data.base_utility_inputs?.map((p) => p.portId)).toEqual(['power', 'separate'])
  })
  it('invalidates cache identity for environment, registry, recipe and plugin version changes', () => {
    const base = computationKey(recipe, DEFAULT_UNIT_SNAPSHOT)
    expect(computationKey(recipe, { ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond: 40 })).not.toBe(base)
    expect(computationKey({ ...recipe, duration_seconds: 5 }, DEFAULT_UNIT_SNAPSHOT)).not.toBe(base)
    modifierRegistry.extra = modifier('extra')
    expect(computationKey(recipe, DEFAULT_UNIT_SNAPSHOT)).not.toBe(base)
  })
  it.each([0, NaN, Infinity])('rejects invalid cycle %s', (duration_seconds) => {
    expect(() => runModifierPipeline({ ...recipe, duration_seconds })).toThrow()
  })
})

it('keeps GT capacity and overclock results invariant under input energy prefixes', () => {
  const base = runModifierPipeline(gt)
  const prefixed = runModifierPipeline({ ...gt, base_utility_inputs: [{
    category: 'energy', id: 'gt_eu', utility_type: 'energy:gt_eu', _uid: 'utility-gt_energy', amount: 0.032,
    time_base: 'rate_per_tick', unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
  }] })
  expect(prefixed.duration_seconds).toBe(base.duration_seconds)
  expect(prefixed.utility_inputs[0].amount).toBe(base.utility_inputs[0].amount)
})


it.each([false, true])('preserves equivalent energy declarations through perfect=%s overclocking', (perfectOverclock) => {
  const declarations = [
    { amount: 32, time_base: 'rate_per_tick' as const },
    { amount: 640, time_base: 'rate_per_sec' as const },
    { amount: 2560, time_base: 'per_cycle' as const },
  ]
  for (const declaration of declarations) {
    const result = runModifierPipeline({ ...gt,
      recipe_type_configuration: { energyHatches: [{ tier: 'MV', amps: 1 }] },
      base_utility_inputs: [{ category: 'energy', id: 'gt_eu', portId: 'power', _uid: 'utility-gt_energy', utility_type: 'energy:gt_eu', unit: [{ baseUnitId: 'EU', exponent: 1 }], ...declaration }],
      active_modifiers: [{ instance_id: 'oc', definition_id: 'gt_overclocker', uiState: { perfectOverclock } }],
    })
    expect(result.duration_seconds).toBe(perfectOverclock ? 1 : 2)
    expect(result.utility_inputs[0].amount).toBe(2560)
  }
})

it.each(['', '   '])('rejects blank final resource identity %j', (id) => {
  expect(() => runModifierPipeline({ ...recipe, outputs: [{ category: 'item', id, amount: 1 }] })).toThrow('must not be blank')
})
