import { multiplyFinite } from '@/common/numeric/finiteArithmetic'
import type { RecipeModifierDefinition, PipelineContext } from '../../modifier.types'

/**
 * Energy Multiplier modifier plugin.
 *
 * Scales GT EU utility input by a configurable multiplier. Only affects resources with
 * `utility_type === 'energy:gt_eu'`. Can be placed up to 4 times.
 */
export const energyMultiplierModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 2,
  id: 'energy_multiplier',
  name: 'Energy Multiplier',
  max_placements: 4,
  compatible_recipe_types: ['gt_electric'],
  ui_schema: [
    {
      key: 'multiplier',
      label: 'Energy Multiplier',
      type: 'number',
      defaultValue: 1.0,
      min: 0.01,
      max: 100,
    },
  ],
  /**
   * Scale GregTech EU utility inputs by the configured multiplier.
   * @param ctx - Current utility input ports.
   * @param uiState - Modifier settings containing the multiplier.
   * @returns The utility input list with EU amounts updated.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const multiplier = Number(uiState.multiplier) || 1.0
    return {
      utilityInputs: ctx.utilityInputs.map(r =>
        r.utility_type === 'energy:gt_eu'
          ? { ...r, amount: multiplyFinite(r.amount, multiplier, `Energy ${r.id} amount`) }
          : { ...r },
      ),
    }
  },
}
