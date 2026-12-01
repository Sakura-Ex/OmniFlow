import { buildResourceId } from '@/common/utils/resourceId'
import { multiplyFinite, sumFinite } from '@/common/numeric/finiteArithmetic'
import { gtEuPerTick } from '@/data/recipeTypes/gtUnits'
import type { RecipeModifierDefinition, PipelineContext } from '../../modifier.types'
import type { Resource } from '@/common/types/resource'
import { GT_VOLTAGE_TIERS, computePowerPool, toGtHatches } from '@/data/recipeTypes/gtPower'

const BOOST_KEY_PREFIX = 'boost:'

/**
 * Return the array index of a given voltage tier ID.
 * @param tierId - The voltage tier identifier.
 * @returns The index in the GT_VOLTAGE_TIERS array, or `-1` if not found.
 */
function tierIndex(tierId: string): number {
  return GT_VOLTAGE_TIERS.findIndex(t => t.id === tierId)
}

/**
 * GT Probability Output modifier plugin.
 *
 * Boosts the probability of recipe outputs based on the voltage tier difference between the
 * recipe's required tier and the machine's highest installed tier. Each tier of difference
 * applies a configurable per-resource probability boost.
 */
export const gtProbabilityOutputModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 2,
  id: 'gt_probability_output',
  name: 'GT Probability Output',
  compatible_recipe_types: ['gt_electric'],
  max_placements: 1,
  ui_schema: [],
  /**
   * Adjust probabilistic output amounts using GregTech voltage-tier boosts.
   * @param ctx - Current outputs, recipe baseline, and unit environment.
   * @param uiState - Per-resource probability boost settings.
   * @returns Output patches when GregTech EU applies.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const baseEu = gtEuPerTick(ctx.baseline.utilityInputs, ctx.baseline.durationSeconds, ctx.units)
    if (baseEu <= 0) return {}

    const recipeTierEntry = GT_VOLTAGE_TIERS.find(t => t.euPerAmp >= baseEu)
    const recipeTierIdx = recipeTierEntry ? tierIndex(recipeTierEntry.id) : -1

    const hatches = toGtHatches(ctx.typeConfiguration.energyHatches)
    const { highestTier } = computePowerPool(hatches)
    const machineTierIdx = tierIndex(highestTier)

    if (recipeTierIdx < 0 || machineTierIdx < 0) return {}

    const tierDiff = Math.max(0, machineTierIdx - recipeTierIdx)
    if (tierDiff === 0) return {}

    /**
     * Adjust expected amounts for outputs with probabilities between zero and one.
     * @param resources - Recipe or utility output ports.
     * @returns A copy of the outputs with applicable boosts reflected in their amounts.
     */
    const applyBoost = <T extends Resource>(resources: readonly T[]): T[] =>
      resources.map(r => {
        const p = r.probability
        if (typeof p !== 'number' || p <= 0 || p >= 1) return { ...r }

        const boostKey = `${BOOST_KEY_PREFIX}${buildResourceId(r.category, r.id)}`
        const boost = Number(uiState[boostKey] ?? 0)
        if (!Number.isFinite(boost) || boost < 0)
          throw new Error(
            `Invalid gt_probability_output.${boostKey}: expected a nonnegative finite number`,
          )
        if (boost === 0) return { ...r }

        const newProb = Math.min(
          1,
          sumFinite(
            [p, multiplyFinite(boost, tierDiff, `Probability ${r.id} boost`)],
            `Probability ${r.id}`,
          ),
        )
        return { ...r, probability: newProb }
      })

    return {
      recipeOutputs: applyBoost(ctx.recipeOutputs),
      utilityOutputs: applyBoost(ctx.utilityOutputs),
    }
  },
}
