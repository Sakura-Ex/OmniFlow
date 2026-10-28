import { describe, expect, it, vi } from 'vitest'

vi.mock('react', () => { throw new Error('Calculation must not load React') })
vi.mock('@/features/recipe/recipeTypes/recipeType.ui.registry', () => { throw new Error('Calculation must not load recipeType UI') })
vi.mock('./modifier.ui.registry', () => { throw new Error('Calculation must not load modifier UI') })
vi.mock('./modifiers/gregtech/gtOverclockerCard', () => { throw new Error('Calculation must not load cards') })
vi.mock('./modifiers/gregtech/gtParallelCard', () => { throw new Error('Calculation must not load cards') })
vi.mock('./modifiers/gregtech/gtProbabilityOutputCard', () => { throw new Error('Calculation must not load cards') })

describe('modifier calculation entry point', () => {
  it('normalizes unknown hatch input and counts only recognized voltage tiers', async () => {
    const { toGtHatches, computePowerPool } = await import('@/data/recipeTypes/gtPower')
    expect(toGtHatches(null)).toEqual([])
    expect(toGtHatches([null, { tier: 123, amps: NaN }, { tier: 'LV', amps: 0 }, { tier: 'LV', amps: -2 }])).toEqual([
      { tier: 'HV', amps: 1 }, { tier: 'HV', amps: 1 },
    ])
    const hatches = [{ tier: 'unknown', amps: 100 }, { tier: 'HV', amps: 1 }, { tier: 'LV', amps: 2 }]
    // HV is 512 EU/amp and LV is 32 EU/amp; unknown tiers supply nothing.
    expect(computePowerPool(hatches)).toEqual({ totalEuPerTick: 576, highestTier: 'HV' })
    expect(computePowerPool([...hatches].reverse())).toEqual({ totalEuPerTick: 576, highestTier: 'HV' })
    expect(computePowerPool([hatches[0]!])).toEqual({ totalEuPerTick: 0, highestTier: 'N/A' })
  })

  it('loads the registry and pipeline without UI dependencies', async () => {
    const core = await import('./index')
    expect(core.getModifierById('gt_parallel')?.evaluate).toBeTypeOf('function')
    expect(core.runModifierPipeline).toBeTypeOf('function')
    const { computePowerPool } = await import('@/data/recipeTypes/gtPower')
    expect(computePowerPool([{ tier: 'HV', amps: 2 }])).toEqual({
      totalEuPerTick: 1024,
      highestTier: 'HV',
    })
  })
})
