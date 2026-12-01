import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react', () => {
  throw new Error('Calculation must not load React')
})
vi.mock('@/features/recipe/recipeTypes/recipeType.ui.registry', () => {
  throw new Error('Calculation must not load recipeType UI')
})
vi.mock('./modifier.ui.registry', () => {
  throw new Error('Calculation must not load modifier UI')
})
vi.mock('./modifiers/gregtech/gtOverclockerCard', () => {
  throw new Error('Calculation must not load cards')
})
vi.mock('./modifiers/gregtech/gtParallelCard', () => {
  throw new Error('Calculation must not load cards')
})
vi.mock('./modifiers/gregtech/gtProbabilityOutputCard', () => {
  throw new Error('Calculation must not load cards')
})
vi.mock('@/features/recipe/recipe.store', () => {
  throw new Error('Calculation must not load the recipe store')
})
vi.mock('@/features/canvas/canvas.store', () => {
  throw new Error('Calculation must not load the canvas store')
})
vi.mock('@/features/settings/settings.store', () => {
  throw new Error('Calculation must not load the settings store')
})

describe('modifier calculation entry point', () => {
  it('combines configured hatch capacity independently of row order', async () => {
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    const hatches = [
      { tier: 'HV', amps: 1 },
      { tier: 'LV', amps: 2 },
    ]
    // HV is 512 EU/amp and LV is 32 EU/amp.
    expect(computePowerPool(hatches)).toEqual({ totalEuPerTick: 576, highestTier: 'HV' })
    expect(computePowerPool([...hatches].reverse())).toEqual({
      totalEuPerTick: 576,
      highestTier: 'HV',
    })
  })

  it.each<{ label: string; value: unknown }>([
    { label: 'missing', value: undefined },
    { label: 'null', value: null },
    { label: 'object', value: { tier: 'LV', amps: 2 } },
    { label: 'string', value: 'LV' },
  ])('returns no hatches for a $label non-array input', async ({ value }) => {
    const { toGtHatches } = await import('@/data/recipeTypes/gtPower')
    expect(toGtHatches(value)).toEqual([])
  })

  it('coerces hatch rows with helper defaults and removes nonpositive amperage', async () => {
    const { toGtHatches } = await import('@/data/recipeTypes/gtPower')
    // This unknown-input helper is separate from the strict persisted trait parser.
    const input = [
      null,
      'bad row',
      {},
      { tier: 42, amps: 2 },
      { tier: 'LV', amps: '2' },
      { tier: 'MV', amps: 'bad' },
      { tier: 'EV', amps: Infinity },
      { tier: 'HV', amps: 0 },
      { tier: 'HV', amps: -2 },
    ]
    const before = structuredClone(input)
    expect(toGtHatches(input)).toEqual([
      { tier: 'HV', amps: 1 },
      { tier: 'HV', amps: 1 },
      { tier: 'HV', amps: 1 },
      { tier: 'HV', amps: 2 },
      { tier: 'LV', amps: 2 },
      { tier: 'MV', amps: 1 },
      { tier: 'EV', amps: 1 },
    ])
    expect(input).toEqual(before)
  })

  it('uses finite-number defaults only when coercion is nonfinite', async () => {
    const { toFiniteNumber } = await import('@/data/recipeTypes/gtPower')
    expect(toFiniteNumber('2')).toBe(2)
    expect(toFiniteNumber(0, 1)).toBe(0)
    expect(toFiniteNumber('bad')).toBe(0)
    expect(toFiniteNumber(undefined, 4)).toBe(4)
  })

  it('ignores unknown voltage tiers without granting power or voltage qualification', async () => {
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    const unknown = { tier: 'unknown', amps: 100 }
    expect(computePowerPool([])).toEqual({ totalEuPerTick: 0, highestTier: 'N/A' })
    expect(computePowerPool([unknown])).toEqual({ totalEuPerTick: 0, highestTier: 'N/A' })
    expect(computePowerPool([unknown, { tier: 'LV', amps: 2 }])).toEqual({
      totalEuPerTick: 64,
      highestTier: 'LV',
    })
    expect(computePowerPool([{ tier: 'LV', amps: 2 }, unknown])).toEqual({
      totalEuPerTick: 64,
      highestTier: 'LV',
    })
  })

  it('loads the registry and pipeline without UI dependencies', async () => {
    const core = await import('./index')
    expect(core.getModifierById('gt_parallel')?.evaluate).toBeTypeOf('function')
    expect(core.runModifierPipeline).toBeTypeOf('function')
    const result = core.runModifierPipeline({
      recipe_id: 'isolated',
      machine_name: 'Machine',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      duration_seconds: 2,
      inputs: [],
      outputs: [{ category: 'item', id: 'plate', amount: 1 }],
      metadata: {},
      active_modifiers: [
        { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 2 } },
      ],
    })
    expect(fixtureValue(result.recipe_outputs[0]).amount).toBe(0.25)
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    expect(computePowerPool([{ tier: 'HV', amps: 2 }])).toEqual({
      totalEuPerTick: 1024,
      highestTier: 'HV',
    })
  })
})
