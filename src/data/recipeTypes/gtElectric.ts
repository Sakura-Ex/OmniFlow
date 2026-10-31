import { computePowerPool, toGtHatches } from './gtPower'
import { gtEuPerTick } from './gtUnits'
import { GT_VOLTAGE_TIERS } from './gtVoltage'
import type { RecipeTypeDefinition } from '@/common/types/resource'
import { z } from 'zod'

const parameters = z
  .object({
    eu_per_tick: z.number().finite().nonnegative().optional(),
  })
  .strict()

export const gtElectricRecipeType: RecipeTypeDefinition = {
  id: 'gt_electric',
  version: 2,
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
                amps: z
                  .number()
                  .finite()
                  .positive()
                  .refine(Number.isInteger, 'Expected an integer'),
              })
              .strict(),
          )
          .parse(value),
      label: '能源仓配置',
      default: [{ tier: 'LV', amps: 1 }],
    },
  },
}
