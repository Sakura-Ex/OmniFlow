import { GT_VOLTAGE_TIERS } from './gtVoltage'
import type { RecipeTypeDefinition } from '@/common/types/resource'
import { z } from 'zod'

const parameters = z.object({
  eu_per_tick: z.number().finite().nonnegative().optional(),
}).strict()

export const gtElectricRecipeType: RecipeTypeDefinition = {
  id: 'gt_electric',
  version: 1,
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
      parse: value => z.array(z.object({
        tier: z.string().refine(id => GT_VOLTAGE_TIERS.some(tier => tier.id === id), 'Unknown voltage tier'),
        amps: z.number().finite().int().positive(),
      }).strict()).parse(value),
      label: '能源仓配置',
      default: [{ tier: 'LV', amps: 1 }],
    },
  },
}
