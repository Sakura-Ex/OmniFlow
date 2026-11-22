import { multiplyFinite, divideFinite, powIntegerFinite } from '@/common/numeric/finiteArithmetic'
import { gtEuPerTick } from '@/data/recipeTypes/gtUnits'
import type { RecipeModifierDefinition, PipelineContext } from '../../modifier.types'
import { GT_VOLTAGE_TIERS, computePowerPool, toGtHatches } from '@/data/recipeTypes/gtPower'
import { UnitSystem } from '@/common/units/UnitSystem'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'

/**
 * Return the index of a voltage tier.
 * @param tierId - Voltage tier identifier.
 * @returns The tier index, or -1 when unknown.
 */
function tierIndex(tierId: string): number {
  return GT_VOLTAGE_TIERS.findIndex(tier => tier.id === tierId)
}

/** Result of evaluating the GregTech overclocking algorithm. */
type GtOverclockResult = {
  /** Whether the machine has sufficient power to start. */
  canStart: boolean
  /** Number of overclock tiers actually applied. */
  actualOverclockCount: number
  /** Final EU-per-tick after overclocking. */
  finalEuPerTick: number
  /** Scale factor applied to duration (1 / 2^oc or 1 / 4^oc). */
  finalDurationScale: number
  /** Final recipe duration in ticks. */
  finalTicks: number
  /** Final recipe duration in seconds. */
  finalDurationSeconds: number
  /** Total available EU-per-tick from the machine's energy pool. */
  totalEuPerTick: number
  /** Highest voltage tier available. */
  highestTier: string
}

/**
 * Evaluate the GregTech overclocking logic and compute the final energy and duration.
 *
 * The algorithm determines how many overclock tiers are possible given the machine's
 * available energy pool. Each overclock tier quadruples EU/t and halves (or quarter-s with
 * perfect overclock) the recipe duration.
 *
 * The overclocking loop stops when the next tier would exceed the available EU pool or
 * would reduce ticks below 1.
 *
 * @example
 * ```ts
 * const result = evaluateGtOverclock(
 *   { energyHatches: [{ tier: 'HV', amps: 2 }], perfectOverclock: false },
 *   128,    // baseEuPerTick (MV)
 *   128,    // workingEuPerTick
 *   10      // baseDurationSeconds
 * )
 * // result.canStart → true
 * // result.actualOverclockCount → 1  (MV → HV)
 * // result.finalEuPerTick → 512     (128 * 4)
 * // result.finalDurationSeconds → 5 (10 / 2)
 * ```
 *
 * @param uiState - The overclocker modifier UI state, expected to contain `energyHatches` and `perfectOverclock`.
 * @param baseEuPerTick - The recipe's baseline EU-per-tick consumption.
 * @param workingEuPerTick - The current EU-per-tick after prior modifiers.
 * @param baseDurationSeconds - The recipe's baseline duration in seconds.
 * @returns A {@link GtOverclockResult} describing whether the machine can start, the overclock count, and the final values.
 * @param units - Explicit unit system for the captured environment.
 */
function evaluateGtOverclock(
  uiState: Record<string, unknown>,
  baseEuPerTick: number,
  workingEuPerTick: number,
  baseDurationSeconds: number,
  units: UnitSystem = new UnitSystem(DEFAULT_UNIT_SNAPSHOT),
): GtOverclockResult {
  const hatches = toGtHatches(uiState.energyHatches)
  const { totalEuPerTick, highestTier } = computePowerPool(hatches)

  const baseTicks = Math.max(1, Math.floor(units.secondsToTicks(baseDurationSeconds)))

  /**
   * Report an unavailable overclock while retaining the original recipe timing.
   * @param eu - Original EU demand per tick.
   * @returns An overclock evaluation with zero applied overclocks.
   */
  const noop = (eu: number): GtOverclockResult => ({
    canStart: false,
    actualOverclockCount: 0,
    finalEuPerTick: eu,
    finalDurationScale: 1,
    finalTicks: baseTicks,
    finalDurationSeconds: units.ticksToSeconds(baseTicks),
    totalEuPerTick,
    highestTier,
  })

  if (workingEuPerTick <= 0 || totalEuPerTick <= 0) return noop(workingEuPerTick)

  if (tierIndex('ULV') < 0) return noop(workingEuPerTick)

  const recipeTierIdx = tierIndex(GT_VOLTAGE_TIERS.find(t => t.euPerAmp >= baseEuPerTick)?.id ?? '')
  const maxTierIdx = tierIndex(highestTier)

  if (recipeTierIdx < 0 || recipeTierIdx > maxTierIdx || workingEuPerTick > totalEuPerTick)
    return noop(workingEuPerTick)

  const perfect = Boolean(uiState.perfectOverclock)
  const timeDivisor = perfect ? 4 : 2
  let eu = workingEuPerTick
  let ticks = baseTicks
  let oc = 0

  while (multiplyFinite(eu, 4, 'Overclock power') <= totalEuPerTick) {
    const nextTicks = Math.floor(
      divideFinite(
        baseTicks,
        powIntegerFinite(timeDivisor, oc + 1, 'Overclock duration divisor'),
        'Overclock ticks',
      ),
    )
    if (nextTicks < 1) break
    eu = multiplyFinite(eu, 4, 'Overclock power')
    ticks = nextTicks
    oc++
  }

  return {
    canStart: true,
    actualOverclockCount: oc,
    finalEuPerTick: eu,
    finalDurationScale:
      oc === 0
        ? 1
        : divideFinite(
            1,
            powIntegerFinite(timeDivisor, oc, 'Overclock duration divisor'),
            'Overclock duration scale',
          ),
    finalTicks: ticks,
    finalDurationSeconds: units.ticksToSeconds(ticks),
    totalEuPerTick,
    highestTier,
  }
}

/**
 * GT Overclocker modifier plugin.
 *
 * Evaluates the overclocking pipeline: if the machine's energy pool is sufficient,
 * it quadruples EU/t and reduces duration accordingly. When the machine cannot start,
 * the skipped transformation is recorded in trace; final eligibility belongs to the recipe type.
 */
export const gtOverclockerModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 3,
  id: 'gt_overclocker',
  after: ['gt_parallel'],
  name: 'GT Overclocker',
  compatible_recipe_types: ['gt_electric'],
  ui_schema: [
    {
      key: 'perfectOverclock',
      label: 'Perfect Overclock',
      type: 'toggle',
      defaultValue: false,
    },
  ],
  /**
   * Apply GregTech overclocking using baseline and current EU rates and the configured hatches.
   * @param ctx - Current recipe state, baseline, and unit environment.
   * @param uiState - Overclock controls for this modifier instance.
   * @returns A timing and utility-input patch when an overclock applies.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const baseEu = gtEuPerTick(ctx.baseline.utilityInputs, ctx.baseline.durationSeconds, ctx.units)
    const workingEu = gtEuPerTick(ctx.utilityInputs, ctx.durationSeconds, ctx.units)
    if (baseEu <= 0) return {}

    const result = evaluateGtOverclock(
      { ...uiState, energyHatches: ctx.typeConfiguration.energyHatches },
      baseEu,
      workingEu,
      ctx.durationSeconds,
      ctx.units,
    )

    if (!result.canStart) {
      return { reason: '供电不足，请提高能源仓电压或数量。' }
    }

    return {
      durationSeconds: result.finalDurationSeconds,
      utilityInputs: ctx.utilityInputs.map(r =>
        r.utility_type === 'energy:gt_eu'
          ? {
              ...r,
              amount: ctx.units.fromRate(
                multiplyFinite(
                  ctx.units.toRate(
                    r.amount,
                    r.unit ?? [{ baseUnitId: 'EU', exponent: 1 }],
                    r.time_base,
                    ctx.durationSeconds,
                  ),
                  powIntegerFinite(4, result.actualOverclockCount, 'Overclock rate factor'),
                  `Overclock ${r.id} rate`,
                ),
                r.unit ?? [{ baseUnitId: 'EU', exponent: 1 }],
                r.time_base,
                result.finalDurationSeconds,
              ),
            }
          : { ...r },
      ),
    }
  },
}
