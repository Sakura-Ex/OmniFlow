import { computePowerPool, toGtHatches } from './gtPower'
import { gtEuPerTick } from './gtUnits'
import { GT_VOLTAGE_TIERS } from './gtVoltage'
import type { RecipeTypeDefinition } from '@/common/types/resource'
import { z } from 'zod'

const parameters = z
  .object({
    eu_per_tick: z.number().nonnegative().optional(),
  })
  .strict()

export const gtElectricRecipeType: RecipeTypeDefinition = {
  id: 'gt_electric',
  version: 2,
  /**
   * Check baseline demand against hatch voltage and effective demand against total hatch power.
   * @param options - Recipe baseline, utility inputs, duration, unit system and type configuration.
   * @param options.baseline - Recipe inputs and duration before modifiers.
   * @param options.utilityInputs - Effective utility inputs after modifiers.
   * @param options.durationSeconds - Effective cycle duration in seconds.
   * @param options.units - Unit system used to convert energy demand to EU per tick.
   * @param options.typeConfiguration - Configured energy hatch tiers and amperages.
   * @returns Eligibility and a power-supply diagnostic when either check fails.
   */
  evaluateEligibility: ({ baseline, utilityInputs, durationSeconds, units, typeConfiguration }) => {
    const baseEu = gtEuPerTick(baseline.utilityInputs, baseline.durationSeconds, units)
    const finalEu = gtEuPerTick(utilityInputs, durationSeconds, units)
    const { totalEuPerTick, highestTier } = computePowerPool(
      toGtHatches(typeConfiguration.energyHatches),
    )
    const recipeTier = GT_VOLTAGE_TIERS.findIndex(tier => tier.euPerAmp >= baseEu)
    const machineTier = GT_VOLTAGE_TIERS.findIndex(tier => tier.id === highestTier)
    // Savings can recover total power, but do not change baseline voltage qualification.
    const voltageFits = baseEu === 0 || (recipeTier >= 0 && recipeTier <= machineTier)
    const eligible = voltageFits && finalEu <= totalEuPerTick
    return { eligible, reasons: eligible ? [] : ['供电不足，请提高能源仓电压或数量。'] }
  },
  /**
   * Parse the GregTech electric archetype parameters.
   * @param input - Raw electrical configuration.
   * @returns Validated parameters with an optional EU-per-tick value.
   * @throws ZodError if the input has an unsupported field or an invalid energy rate.
   */
  parseParameters: input => parameters.parse(input),
  name: '格雷电力配方类型',
  fixed_utilities: {
    gt_energy: {
      type: 'energy:gt_eu',
      editable_fields: ['amount', 'unit', 'displayUnit', 'time_base'],
      scaling: 'per_cycle',
      parameter_key: 'eu_per_tick',
      resource_id: 'gt_eu',
      routing_mode: 'global',
      time_base: 'rate_per_tick',
      io: 'input',
    },
  },
  default_modifiers: ['gt_overclocker'],
  traits: {
    energyHatches: {
      key: 'energyHatches',
      /**
       * Parse the configured energy hatches.
       * @param value - Raw array of tier and amperage settings.
       * @returns Validated list of voltage tiers and positive integral amperage values.
       * @throws ZodError if a hatch has an unsupported tier, invalid amperage, or unknown field.
       */
      parse: value =>
        z
          .array(
            z
              .object({
                tier: z
                  .string()
                  .refine(
                    id => GT_VOLTAGE_TIERS.some(tier => tier.id === id),
                    'Unknown voltage tier',
                  ),
                amps: z.number().positive().refine(Number.isInteger, 'Expected an integer'),
              })
              .strict(),
          )
          .parse(value),
      label: '能源仓配置',
      default: [{ tier: 'LV', amps: 1 }],
    },
  },
}
