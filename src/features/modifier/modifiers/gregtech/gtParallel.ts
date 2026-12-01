import { multiplyFinite, divideFinite } from '@/common/numeric/finiteArithmetic'
import { gtEuPerTick } from '@/data/recipeTypes/gtUnits'
import type { RecipeModifierDefinition, PipelineContext } from '../../modifier.types'
import type { Resource } from '@/common/types/resource'
import { computePowerPool, toGtHatches, toFiniteNumber } from '@/data/recipeTypes/gtPower'

/** User-selectable GT parallel limits shared by calculation and presentation. */
export const GT_PARALLEL_LIMITS = [
  1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 262144, 1048576,
] as const
/** Default selection for a new GT parallel modifier. */
export const DEFAULT_GT_PARALLEL_LIMIT = 4

/**
 * Evaluate how many parallel operations are possible given the machine's energy pool.
 *
 * The actual parallel count is the minimum of `floor(totalEuPerTick / baseEuPerTick)` and the
 * user-configured `parallelLimit`. Returns `canStart: false` when the machine lacks sufficient
 * energy or the calculated parallel count is zero. Native zero-demand recipes use the user limit.
 *
 * @param uiState - The parallel modifier UI state, expected to contain `energyHatches` and `parallelLimit`.
 * @param baseEuPerTick - The recipe's baseline EU-per-tick consumption for a single operation.
 * @returns An object indicating whether the machine can start, the actual parallel count, total EU/t, and the highest voltage tier.
 */
function evaluateGtParallel(
  uiState: Record<string, unknown>,
  baseEuPerTick: number,
): { canStart: boolean; actualParallel: number; totalEuPerTick: number; highestTier: string } {
  const hatches = toGtHatches(uiState.energyHatches)
  const { totalEuPerTick, highestTier } = computePowerPool(hatches)

  const parallelLimit = toFiniteNumber(uiState.parallelLimit, DEFAULT_GT_PARALLEL_LIMIT)
  // Zero-demand recipes use the explicit user limit instead of a power-derived bound.
  if (baseEuPerTick === 0)
    return { canStart: true, actualParallel: parallelLimit, totalEuPerTick, highestTier }
  if (baseEuPerTick < 0 || totalEuPerTick <= 0) {
    return { canStart: false, actualParallel: 0, totalEuPerTick, highestTier }
  }

  const actualParallel = Math.min(
    Math.floor(divideFinite(totalEuPerTick, baseEuPerTick, 'Parallel power ratio')),
    parallelLimit,
  )

  if (actualParallel <= 0) {
    return { canStart: false, actualParallel: 0, totalEuPerTick, highestTier }
  }

  return { canStart: true, actualParallel, totalEuPerTick, highestTier }
}

/**
 * GT Parallel modifier plugin.
 *
 * Scales all resource inputs and outputs by the number of parallel operations the machine's
 * energy pool can sustain. Insufficient power skips this step; the recipe type checks final eligibility.
 */
export const gtParallelModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 3,
  id: 'gt_parallel',
  name: 'GT Parallel',
  compatible_recipe_types: ['gt_electric'],
  ui_schema: [
    {
      key: 'parallelLimit',
      label: 'Parallel Limit',
      type: 'select',
      options: GT_PARALLEL_LIMITS.map(String),
      defaultValue: String(DEFAULT_GT_PARALLEL_LIMIT),
    },
  ],
  /**
   * Apply the parallel count supported by the GregTech power configuration.
   * @param ctx - Current recipe state, baseline, and configured energy hatches.
   * @param uiState - Parallel settings for this modifier instance.
   * @returns A patch containing the parallel count and scaled port amounts when parallelization applies.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const baseEu = gtEuPerTick(ctx.baseline.utilityInputs, ctx.baseline.durationSeconds, ctx.units)
    const result = evaluateGtParallel(
      { ...uiState, energyHatches: ctx.typeConfiguration.energyHatches },
      baseEu,
    )

    if (!result.canStart) {
      return { reason: '供电不足，请提高能源仓电压或数量。' }
    }

    if (result.actualParallel <= 1) return { actualParallel: 1 }

    const p = result.actualParallel
    /**
     * Scale slot-bound amounts while preserving machine-bound and fixed occupancy quantities.
     * @param r - Recipe or utility port to evaluate.
     * @returns A port with its amount adjusted according to its scaling rule.
     */
    const mul = <T extends Resource>(r: T): T =>
      r.scaling === 'per_running_machine' ||
      r.scaling === 'per_installed_machine' ||
      (r.consumable === false &&
        r.occupancy_basis !== 'per_parallel_slot' &&
        r.scaling !== 'per_parallel_slot')
        ? { ...r }
        : { ...r, amount: multiplyFinite(r.amount, p, `Parallel ${r.id} amount`) }

    return {
      actualParallel: p,
      recipeInputs: ctx.recipeInputs.map(mul),
      recipeOutputs: ctx.recipeOutputs.map(mul),
      utilityInputs: ctx.utilityInputs.map(mul),
      utilityOutputs: ctx.utilityOutputs.map(mul),
    }
  },
}
