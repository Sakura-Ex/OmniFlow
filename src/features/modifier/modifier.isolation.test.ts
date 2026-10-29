import { describe, expect, it, vi } from 'vitest'

vi.mock('react', () => { throw new Error('Calculation must not load React') })
vi.mock('@/features/recipe/recipeTypes/recipeType.ui.registry', () => { throw new Error('Calculation must not load recipeType UI') })
vi.mock('./modifier.ui.registry', () => { throw new Error('Calculation must not load modifier UI') })
vi.mock('./modifiers/gregtech/gtOverclockerCard', () => { throw new Error('Calculation must not load cards') })
vi.mock('./modifiers/gregtech/gtParallelCard', () => { throw new Error('Calculation must not load cards') })
vi.mock('./modifiers/gregtech/gtProbabilityOutputCard', () => { throw new Error('Calculation must not load cards') })
vi.mock('@/features/recipe/recipe.store', () => { throw new Error('Calculation must not load the recipe store') })
vi.mock('@/features/canvas/canvas.store', () => { throw new Error('Calculation must not load the canvas store') })
vi.mock('@/features/settings/settings.store', () => { throw new Error('Calculation must not load the settings store') })

describe('modifier calculation entry point', () => {
  it('combines configured hatch capacity independently of row order', async () => {
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    const hatches = [{ tier: 'HV', amps: 1 }, { tier: 'LV', amps: 2 }]
    // HV is 512 EU/amp and LV is 32 EU/amp.
    expect(computePowerPool(hatches)).toEqual({ totalEuPerTick: 576, highestTier: 'HV' })
    expect(computePowerPool([...hatches].reverse())).toEqual({ totalEuPerTick: 576, highestTier: 'HV' })
  })

  it('loads the registry and pipeline without UI dependencies', async () => {
    const core = await import('./index')
    expect(core.getModifierById('gt_parallel')?.evaluate).toBeTypeOf('function')
    expect(core.runModifierPipeline).toBeTypeOf('function')
    const result = core.runModifierPipeline({
      recipe_id: 'isolated', machine_name: 'Machine', system: 'custom', recipe_type_id: 'custom_generic',
      duration_seconds: 2, inputs: [], outputs: [{ category: 'item', id: 'plate', amount: 1 }], metadata: {},
      active_modifiers: [{ instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 2 } }],
    })
    expect(result.recipe_outputs[0]!.amount).toBe(0.25)
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    expect(computePowerPool([{ tier: 'HV', amps: 2 }])).toEqual({
      totalEuPerTick: 1024,
      highestTier: 'HV',
    })
  })
})
