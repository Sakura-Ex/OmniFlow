import type { RecipeTypeDefinition } from '@/common/types/resource'
import { z } from 'zod'

export const fluidNetworkedRecipeType: RecipeTypeDefinition = {
  id: 'fluid_networked',
  version: 1,
  /**
   * Validate and parse parameters for the networked fluid recipe type.
   * @param parameters - Raw parameter data.
   * @returns An empty parameter object.
   * @throws ZodError if the input is missing or contains any fields.
   */
  parseParameters: parameters => z.object({}).strict().parse(parameters),
  name: '流体公用配方类型',
  fixed_utilities: {
    cooling_water: {
      type: 'fluid:water',
      editable_fields: ['amount', 'unit', 'displayUnit', 'routing_mode'],
      scaling: 'per_cycle',
      resource_id: 'water',
      routing_mode: 'global',
      time_base: 'rate_per_sec',
      io: 'input',
    },
  },
  default_modifiers: [],
}
